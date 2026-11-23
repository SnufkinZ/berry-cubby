#pragma once
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct RoomEngine RoomEngine;
/* All operations on one engine must run on its owning serial thread. */
RoomEngine *room_create(size_t heap_bytes, size_t stack_bytes);
const char *room_run(RoomEngine *room, const char *turn, size_t length,
                     int load_ms, int message_ms, int effects_bytes, int checkpoint_bytes);
void room_destroy(RoomEngine *room);
void room_release_result(RoomEngine *room);
#ifdef __cplusplus
}
#endif
