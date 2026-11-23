#include <jni.h>
#include <cstring>
#include <new>
#include "engine.h"

extern "C" JNIEXPORT jlong JNICALL
Java_expo_modules_quickjsengine_QuickJSEngineModule_allocate(JNIEnv *, jobject, jint heap, jint stack) {
    return reinterpret_cast<jlong>(room_create(heap, stack));
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_expo_modules_quickjsengine_QuickJSEngineModule_execute(JNIEnv *env, jobject, jlong handle,
        jbyteArray bytes, jint load, jint message, jint effects, jint checkpoint) {
    // JS_ParseJSON requires a trailing NUL. Standard UTF-8 preserves non-BMP room text.
    const jsize length = env->GetArrayLength(bytes);
    auto *input = new (std::nothrow) char[static_cast<size_t>(length) + 1];
    if (!input) return nullptr;
    env->GetByteArrayRegion(bytes, 0, length, reinterpret_cast<jbyte *>(input));
    input[length] = 0;
    const char *wire = room_run(reinterpret_cast<RoomEngine *>(handle), input, length,
                                load, message, effects, checkpoint);
    delete[] input;
    const auto size = static_cast<jsize>(strlen(wire));
    jbyteArray result = env->NewByteArray(size);
    if (result) env->SetByteArrayRegion(result, 0, size, reinterpret_cast<const jbyte *>(wire));
    room_release_result(reinterpret_cast<RoomEngine *>(handle));
    return result;
}

extern "C" JNIEXPORT void JNICALL
Java_expo_modules_quickjsengine_QuickJSEngineModule_release(JNIEnv *, jobject, jlong handle) {
    room_destroy(reinterpret_cast<RoomEngine *>(handle));
}
