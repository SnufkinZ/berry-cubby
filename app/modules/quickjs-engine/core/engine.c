#include "engine.h"
#include "../vendor/quickjs.h"
#include <stdlib.h>
#include <string.h>
#include <time.h>

struct RoomEngine {
    JSRuntime *rt;
    JSContext *ctx;
    JSValue dispatch;
    const char *diagnostic;
    char *wire;
    size_t length, capacity, used[2], cap[2];
    double deadline;
    const char *fault;
    int rejections;
};

static double monotonic_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1000000.0;
}

static int interrupt(JSRuntime *rt, void *opaque) {
    RoomEngine *room = opaque;
    if (!room->fault && monotonic_ms() >= room->deadline) room->fault = "timeout";
    return room->fault != NULL;
}

/* Sticky even when a script catches a QuickJS resource exception. */
void room_resource_fault(JSRuntime *rt, const char *reason) {
    RoomEngine *room = JS_GetRuntimeOpaque(rt);
    if (room && !room->fault) room->fault = reason;
}

static void rejection(JSContext *ctx, JSValueConst promise, JSValueConst reason,
                      bool handled, void *opaque) {
    RoomEngine *room = opaque;
    room->rejections += handled ? -1 : 1;
}

RoomEngine *room_create(size_t heap_bytes, size_t stack_bytes) {
    RoomEngine *room = calloc(1, sizeof(*room));
    if (!room) return NULL;
    room->rt = JS_NewRuntime();
    if (!room->rt) { free(room); return NULL; }
    JS_SetMemoryLimit(room->rt, heap_bytes);
    JS_SetMaxStackSize(room->rt, stack_bytes);
    JS_SetCanBlock(room->rt, false);
    JS_SetRuntimeOpaque(room->rt, room);
    room->ctx = JS_NewContext(room->rt);
    if (!room->ctx) { JS_FreeRuntime(room->rt); free(room); return NULL; }
    room->dispatch = JS_UNDEFINED;
    JS_SetInterruptHandler(room->rt, interrupt, room);
    JS_SetHostPromiseRejectionTracker(room->rt, rejection, room);
    return room;
}

static bool append(RoomEngine *room, const char *data, size_t n) {
    size_t need = room->length + n + 1;
    if (need > room->capacity) {
        size_t size = need + need / 2;
        size_t max = room->cap[0] + room->cap[1] + 64;
        if (size > max) size = max;
        if (size < need) { room->fault = "output"; return false; }
        char *next = realloc(room->wire, size);
        if (!next) { room->fault = "memory"; return false; }
        room->wire = next;
        room->capacity = size;
    }
    memcpy(room->wire + room->length, data, n);
    room->length += n;
    room->wire[room->length] = 0;
    return true;
}

/* This sink is passed only to the trusted encoder. Both sections stay private
   until every job succeeds. Count actual UTF-8, including JSON punctuation. */
static JSValue write_chunk(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    RoomEngine *r = JS_GetRuntimeOpaque(JS_GetRuntime(ctx));
    int32_t section;
    if (argc != 2 || JS_ToInt32(ctx, &section, argv[0]) < 0 || (section != 0 && section != 1))
        return JS_ThrowInternalError(ctx, "invalid wire section");
    size_t bytes;
    const char *s = JS_ToCStringLen(ctx, &bytes, argv[1]);
    if (!s) return JS_EXCEPTION;
    bool first = r->used[section] == 0;
    if (bytes > r->cap[section] - r->used[section]) r->fault = "output";
    else if (bytes && !r->fault) {
        r->used[section] += bytes;
        if (first && section == 0) {
            if (s[0] != '{' || !append(r, "{\"ok\":true,", 11)) goto fail;
            if (!append(r, s + 1, bytes - 1)) goto fail;
        } else {
            if (first && section == 1) {
                if (!r->length || r->wire[r->length - 1] != '}') goto fail;
                r->length--;
                if (!append(r, ",\"checkpoint\":", 14)) goto fail;
            }
            if (!append(r, s, bytes)) goto fail;
        }
    }
    JS_FreeCString(ctx, s);
    return r->fault ? JS_ThrowInternalError(ctx, "wire limit") : JS_UNDEFINED;
fail:
    JS_FreeCString(ctx, s);
    return JS_ThrowInternalError(ctx, "invalid wire frame");
}

static JSValue call(RoomEngine *room, const char *phase, JSValueConst turn) {
    JSContext *ctx = room->ctx;
    JSValue sink = !strcmp(phase, "finish") ? JS_NewCFunction(ctx, write_chunk, "write", 2) : JS_UNDEFINED;
    JSValue args[] = { JS_NewString(ctx, phase), turn, sink };
    JSValue result = JS_Call(ctx, room->dispatch, JS_UNDEFINED, 3, args);
    JS_FreeValue(ctx, sink);
    JS_FreeValue(ctx, args[0]);
    return result;
}

static int drain(RoomEngine *room) {
    while (JS_IsJobPending(room->rt)) {
        JSContext *ctx;
        if (interrupt(room->rt, room) || JS_ExecutePendingJob(room->rt, &ctx) < 0) return -1;
    }
    return room->rejections ? -1 : 0;
}

#define FAIL(reason, message) "{\"ok\":false,\"reason\":\"" reason "\",\"detail\":\"" message "\"}"
extern void room_disable_compiler(JSContext *ctx);
const char *room_run(RoomEngine *room, const char *json, size_t length,
                     int load_ms, int message_ms, int effects, int checkpoint) {
    JSContext *ctx = room->ctx;
    const bool loading = JS_IsUndefined(room->dispatch);
    JS_UpdateStackTop(room->rt);
    room_release_result(room);
    room->cap[0] = effects;
    room->cap[1] = checkpoint;
    bool complete = false;
    room->deadline = monotonic_ms() + (loading ? load_ms : message_ms);
    JSValue turn = JS_ParseJSON(ctx, json, length, "turn");
    JSValue value = JS_UNDEFINED;
    if (JS_IsException(turn)) goto done;
    if (loading) {
        JSValue source = JS_GetPropertyStr(ctx, turn, "guest");
        size_t n;
        const char *code = JS_ToCStringLen(ctx, &n, source);
        if (code) {
            room->dispatch = JS_Eval(ctx, code, n, "guest.js", JS_EVAL_TYPE_GLOBAL);
            JS_FreeCString(ctx, code);
        }
        JS_FreeValue(ctx, source);
        if (!JS_IsFunction(ctx, room->dispatch)) goto done;
        value = call(room, "compile", turn);
        room_disable_compiler(ctx);
        if (JS_IsException(value)) goto done;
        JS_FreeValue(ctx, value);
    }
    value = call(room, "begin", turn);
    do {
        if (JS_IsException(value) || drain(room) < 0) goto done;
        JS_FreeValue(ctx, value);
        value = call(room, "watch", JS_UNDEFINED);
    } while (JS_IsJobPending(room->rt));
    if (JS_IsException(value) || room->rejections) goto done;
    JS_FreeValue(ctx, value);
    value = call(room, "finish", JS_UNDEFINED);
    if (JS_IsJobPending(room->rt) || room->rejections) goto done;
    if (JS_IsBool(value) && JS_ToBool(ctx, value) && room->used[1])
        complete = append(room, "}", 1);
    else if (JS_IsString(value)) {
        size_t bytes;
        room->diagnostic = JS_ToCStringLen(ctx, &bytes, value);
        if (room->diagnostic && bytes > (size_t)effects) room->fault = "output";
    }
done:
    JS_FreeValue(ctx, value);
    JS_FreeValue(ctx, turn);
    interrupt(room->rt, room);
    if (room->fault) {
        if (!strcmp(room->fault, "timeout")) return FAIL("timeout", "turn deadline expired");
        if (!strcmp(room->fault, "memory")) return FAIL("memory", "runtime memory limit");
        if (!strcmp(room->fault, "stack")) return FAIL("stack", "runtime stack limit");
        return FAIL("output", "turn output limit");
    }
    if (complete) return room->wire;
    return room->diagnostic ? room->diagnostic : FAIL("error", "guest evaluation or microtask failed");
}

void room_release_result(RoomEngine *room) {
    free(room->wire);
    room->wire = NULL;
    room->length = room->capacity = room->used[0] = room->used[1] = 0;
    if (room->diagnostic) JS_FreeCString(room->ctx, room->diagnostic);
    room->diagnostic = NULL;
}

void room_destroy(RoomEngine *room) {
    if (!room) return;
    room_release_result(room);
    JS_FreeValue(room->ctx, room->dispatch);
    JS_FreeContext(room->ctx);
    JS_FreeRuntime(room->rt);
    free(room);
}
