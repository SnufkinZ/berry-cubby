package expo.modules.keyboardimages

import android.content.Context
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import androidx.core.view.ContentInfoCompat
import androidx.core.view.ViewCompat
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread

class KeyboardImagesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KeyboardImages")
    View(KeyboardImagesArea::class) {
      Events("onImage")
    }
  }
}

private const val MAX_BYTES = 20L * 1024 * 1024

/**
 * Lets the text input inside it take pictures from the keyboard (stickers,
 * GIFs), the clipboard or a drag. React Native's input is an AppCompatEditText,
 * which offers its keyboard whatever its content listener accepts.
 */
class KeyboardImagesArea(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onImage by EventDispatcher()

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    inputIn(child)?.let(::listen)
  }

  private fun inputIn(view: View): EditText? {
    if (view is EditText) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) inputIn(view.getChildAt(i))?.let { return it }
    }
    return null
  }

  private fun listen(input: EditText) {
    ViewCompat.setOnReceiveContentListener(input, arrayOf("image/*")) { _, payload ->
      val split = payload.partition { item -> item.uri != null }
      split.first?.let(::take)
      // Text goes on into the input as usual.
      split.second
    }
  }

  /** The right to read the picture lasts as long as `payload` does, so it is copied before that is let go. */
  private fun take(payload: ContentInfoCompat) {
    thread {
      for (i in 0 until payload.clip.itemCount) {
        val copy = payload.clip.getItemAt(i).uri?.let(::copy) ?: continue
        post { onImage(mapOf("uri" to Uri.fromFile(copy).toString())) }
      }
    }
  }

  private fun copy(uri: Uri): File? {
    val file = File(context.cacheDir, "keyboard-${UUID.randomUUID()}")
    return try {
      val whole = context.contentResolver.openInputStream(uri)?.use { from ->
        file.outputStream().use { to ->
          val buffer = ByteArray(64 * 1024)
          var size = 0L
          while (true) {
            val n = from.read(buffer)
            if (n < 0) break
            size += n
            if (size > MAX_BYTES) break
            to.write(buffer, 0, n)
          }
          size in 1..MAX_BYTES
        }
      } ?: false
      if (whole) file else { file.delete(); null }
    } catch (e: Exception) {
      file.delete()
      null
    }
  }
}
