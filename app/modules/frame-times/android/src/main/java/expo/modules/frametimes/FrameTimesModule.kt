package expo.modules.frametimes

import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.view.FrameMetrics
import android.view.Window
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The system's own record of the frames of the app's window, for the engine's
 * test (docs/ui/design_world_engine.md §7.1). Only runs between `start` and
 * `stop`, and keeps the screen on meanwhile. Times are milliseconds of the clock `performance.now()` uses.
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

    OnDestroy {
      record?.let { old -> Handler(Looper.getMainLooper()).post { old.end() } }
      record = null
    }
  }
}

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
