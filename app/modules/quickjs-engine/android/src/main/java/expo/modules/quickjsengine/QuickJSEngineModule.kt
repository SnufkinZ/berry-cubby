package expo.modules.quickjsengine

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

class QuickJSEngineModule : Module() {
  companion object {
    init { System.loadLibrary("room_engine") }
    private val queue = Executors.newSingleThreadExecutor { job -> Thread(job, "Room engine") }
  }
  private val rooms = mutableMapOf<Int, Long>()
  private var next = 1
  private external fun allocate(heap: Int, stack: Int): Long
  private external fun execute(handle: Long, input: ByteArray, load: Int, message: Int, effects: Int, checkpoint: Int): ByteArray?
  private external fun release(handle: Long)

  private fun submit(promise: Promise, job: () -> Any?) {
    queue.execute {
      try { promise.resolve(job()) }
      catch (e: Exception) { promise.reject("ERR_ROOM_ENGINE", e.message, e) }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("QuickJSEngine")
    AsyncFunction("create") { heap: Int, stack: Int, promise: Promise ->
      submit(promise) {
        val handle = allocate(heap, stack)
        check(handle != 0L) { "Could not allocate runtime" }
        val id = next++
        rooms[id] = handle
        id
      }
    }
    AsyncFunction("run") { id: Int, input: String, budgets: List<Int>, promise: Promise ->
      submit(promise) {
        val handle = rooms[id] ?: error("Runtime expired")
        val result = execute(handle, input.toByteArray(Charsets.UTF_8), budgets[0], budgets[1], budgets[2], budgets[3])
        checkNotNull(result) { "Could not transfer result" }.toString(Charsets.UTF_8)
      }
    }
    AsyncFunction("destroy") { id: Int, promise: Promise ->
      submit(promise) { rooms.remove(id)?.let(::release); null }
    }
    OnDestroy {
      queue.execute { rooms.values.forEach(::release); rooms.clear() }
    }
  }
}
