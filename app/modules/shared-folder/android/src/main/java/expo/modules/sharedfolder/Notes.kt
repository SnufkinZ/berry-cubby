package expo.modules.sharedfolder

/** One file or folder. `id` is the provider's own name for it, good only under the same tree. */
internal class Entry(val id: String, val name: String, val folder: Boolean, val modified: Long, val size: Long) {
  fun toMap() = mapOf("id" to id, "name" to name, "folder" to folder, "modified" to modified, "size" to size)
}

/** What came of reading a note. */
internal sealed interface Reading {
  class Text(val text: String) : Reading
  object TooLarge : Reading
  object Failed : Reading
}

/**
 * Texts already read, so a second search need not read them again. In memory
 * only. `tree` tells folders and providers apart, whose ids may be alike.
 */
internal class TextCache(private val max: Long = 20L * 1024 * 1024) {
  private class Kept(val modified: Long, val size: Long, val bytes: Long, val text: String)

  private val kept = LinkedHashMap<Pair<String, String>, Kept>(16, 0.75f, true)

  /** Bytes as read: a provider may not know a file's size. */
  var held = 0L
    private set

  /** Changes with every `clear`, so that a read begun before one leaves nothing behind. */
  @get:Synchronized
  var age = 0
    private set

  @Synchronized
  fun get(tree: String, note: Entry): String? =
    kept[tree to note.id]?.takeIf { it.modified == note.modified && it.size == note.size }?.text

  @Synchronized
  fun put(tree: String, note: Entry, text: String, bytes: Long, begun: Int) {
    // Without a date nothing would tell an old text from a new one.
    if (begun != age || note.modified == 0L || bytes > max) return
    forget(tree, note.id)
    kept[tree to note.id] = Kept(note.modified, note.size, bytes, text)
    held += bytes
    val oldest = kept.entries.iterator()
    while (held > max && oldest.hasNext()) {
      held -= oldest.next().value.bytes
      oldest.remove()
    }
  }

  @Synchronized
  fun forget(tree: String, id: String) {
    kept.remove(tree to id)?.let { held -= it.bytes }
  }

  @Synchronized
  fun clear() {
    kept.clear()
    held = 0
    age++
  }
}
