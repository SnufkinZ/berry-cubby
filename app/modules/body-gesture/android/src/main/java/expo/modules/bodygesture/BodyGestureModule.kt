package expo.modules.bodygesture

import android.content.Context
import android.graphics.Rect
import android.os.Build
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

class BodyGestureModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BodyGesture")
    View(BodyGestureArea::class) {}
  }
}

/** Android maps the view-local rectangle to the screen as the figure moves. */
class BodyGestureArea(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      systemGestureExclusionRects = listOf(Rect(0, 0, w, h))
    }
  }
}
