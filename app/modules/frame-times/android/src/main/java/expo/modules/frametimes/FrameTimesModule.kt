package expo.modules.frametimes

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Base64
import android.view.FrameMetrics
import android.view.Window
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream

/**
 * The system's own record of the frames of the app's window, for the engine's
 * test (docs/ui/design_world_engine.md §7.1). Only runs between `start` and
 * `stop`, and keeps the screen on meanwhile. Also how the app's runs ended and what memory there is. Times are milliseconds of the clock `performance.now()` uses.
 */
class FrameTimesModule : Module() {
  private var record: FrameRecord? = null

  override fun definition() = ModuleDefinition {
    Name("FrameTimes")

    /** False where the system keeps no such record. */
    AsyncFunction("start") {
      record?.end()
      record = null
      val window = appContext.currentActivity?.window
      window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      if (window != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        record = FrameRecord(window).also { it.begin() }
      }
      record != null
    }.runOnQueue(Queues.MAIN)

    /** Six numbers a frame, one frame after the other. */
    AsyncFunction("stop") {
      appContext.currentActivity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      val times = record?.end() ?: emptyList<Double>()
      record = null
      times
    }.runOnQueue(Queues.MAIN)

    /** The most frames a second this screen can show at its present size. */
    AsyncFunction("best") {
      val display = appContext.currentActivity?.window?.decorView?.display
      val now = display?.mode
      display?.supportedModes
        ?.filter { it.physicalWidth == now?.physicalWidth && it.physicalHeight == now?.physicalHeight }
        ?.maxOfOrNull { it.refreshRate.toDouble() } ?: 0.0
    }.runOnQueue(Queues.MAIN)

    /** What the app takes of the phone's memory now, in megabytes, with what the graphics chip holds for it. */
    AsyncFunction("memory") {
      val info = Debug.MemoryInfo()
      Debug.getMemoryInfo(info)
      info.totalPss / 1024.0
    }

    /** How earlier runs of the app ended, the last first (design_agent §4.9). Android keeps this from version 11 on. */
    AsyncFunction("exits") {
      pastExits()
    }

    /** What the system wrote about the one that ended at this time. */
    AsyncFunction("trace") { at: Double ->
      traceOf(at)
    }

    /** The phone's memory, in megabytes. */
    AsyncFunction("phone") {
      val info = ActivityManager.MemoryInfo()
      val manager = activityManager()
      manager?.getMemoryInfo(info)
      mapOf<String, Any>(
        "total" to info.totalMem / MEGABYTE,
        "free" to info.availMem / MEGABYTE,
        "most" to (manager?.memoryClass ?: 0).toDouble(),
        "low" to info.lowMemory
      )
    }

    OnDestroy {
      record?.let { old -> Handler(Looper.getMainLooper()).post { old.end() } }
      record = null
    }
  }

  private fun activityManager(): ActivityManager? =
    appContext.reactContext?.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager

  private fun exitsNow(): List<ApplicationExitInfo> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList()
    val name = appContext.reactContext?.packageName ?: return emptyList()
    return activityManager()?.getHistoricalProcessExitReasons(name, 0, MOST_EXITS) ?: emptyList()
  }

  private fun pastExits(): List<Map<String, Any?>> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList()
    return exitsNow().map { exit ->
      mapOf(
        "at" to exit.timestamp.toDouble(),
        "reason" to reasonOf(exit),
        "why" to (exit.description ?: ""),
        "mb" to exit.pss / 1024.0,
        "front" to (exit.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE)
      )
    }
  }

  private fun reasonOf(exit: ApplicationExitInfo): String = when (exit.reason) {
    ApplicationExitInfo.REASON_EXIT_SELF -> "ended itself, status ${exit.status}"
    ApplicationExitInfo.REASON_SIGNALED -> "stopped by signal ${exit.status}"
    ApplicationExitInfo.REASON_LOW_MEMORY -> "the phone had no memory left"
    ApplicationExitInfo.REASON_CRASH -> "crash in Java or JavaScript"
    ApplicationExitInfo.REASON_CRASH_NATIVE -> "crash in native code"
    ApplicationExitInfo.REASON_ANR -> "did not answer"
    ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "could not start"
    ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "a permission changed"
    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "used too much"
    ApplicationExitInfo.REASON_USER_REQUESTED -> "closed by the user"
    ApplicationExitInfo.REASON_USER_STOPPED -> "the user was stopped"
    ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "something it needs ended"
    else -> "other, ${exit.reason}"
  }

  /** What the system wrote about a crash of native code, in its own binary form, or about a stop, as text. The app picks out of it what may be handed on. */
  private fun traceOf(at: Double): Map<String, Any>? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    val exit = exitsNow().firstOrNull { it.timestamp.toDouble() == at } ?: return null
    val crash = exit.reason == ApplicationExitInfo.REASON_CRASH_NATIVE
    if (!crash && exit.reason != ApplicationExitInfo.REASON_ANR) return null
    return try {
      exit.traceInputStream?.use { stream ->
        val out = ByteArrayOutputStream()
        val part = ByteArray(64 * 1024)
        while (out.size() < TRACE_BYTES) {
          val read = stream.read(part)
          if (read < 0) break
          out.write(part, 0, read)
        }
        val bytes = out.toByteArray()
        mapOf<String, Any>(
          "crash" to crash,
          "data" to if (crash) Base64.encodeToString(bytes, Base64.NO_WRAP) else String(bytes, Charsets.UTF_8)
        )
      }
    } catch (_: Exception) {
      null
    }
  }
}

private const val MEGABYTE = 1024.0 * 1024.0
private const val MOST_EXITS = 10
private const val TRACE_BYTES = 2 * 1024 * 1024

/** Listens on a thread of its own, so that it takes nothing from what it measures. */
private class FrameRecord(private val window: Window) : Window.OnFrameMetricsAvailableListener {
  private val thread = HandlerThread("frame-times")
  private val times = ArrayList<Double>()

  fun begin() {
    thread.start()
    window.addOnFrameMetricsAvailableListener(this, Handler(thread.looper))
  }

  fun end(): List<Double> {
    try {
      window.removeOnFrameMetricsAvailableListener(this)
    } catch (_: IllegalArgumentException) {
      // The window was already gone.
    }
    thread.quitSafely()
    return synchronized(times) { ArrayList(times) }
  }

  override fun onFrameMetricsAvailable(window: Window, metrics: FrameMetrics, dropCount: Int) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val late = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    // The rate is the one the system lets the app draw at just now; phones change it as they go.
    val rate = window.decorView.display?.refreshRate?.toDouble() ?: 0.0
    synchronized(times) {
      times.add(metrics.getMetric(FrameMetrics.INTENDED_VSYNC_TIMESTAMP) / NANOS)
      times.add(metrics.getMetric(FrameMetrics.VSYNC_TIMESTAMP) / NANOS)
      times.add(metrics.getMetric(FrameMetrics.TOTAL_DURATION) / NANOS)
      times.add(if (late) metrics.getMetric(FrameMetrics.DEADLINE) / NANOS else 0.0)
      times.add(rate)
      times.add(dropCount.toDouble())
    }
  }

  private companion object {
    const val NANOS = 1_000_000.0
  }
}
