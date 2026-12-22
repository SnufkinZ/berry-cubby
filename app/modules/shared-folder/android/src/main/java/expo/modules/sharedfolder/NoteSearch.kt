package expo.modules.sharedfolder

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Looks through every `.md` file below a folder, the newest first. When the
 * time is up it answers with what it has: `stop` is told to break off reads
 * still under way, and nobody waits for them.
 */
internal class NoteSearch(
  private val children: (String?) -> List<Entry>,
  private val text: (Entry) -> Reading,
  private val stop: () -> Unit = {}
) {
  private class Note(val path: String, val entry: Entry)
  private class Hit(val note: Note, val score: Int, val line: String)

  /** Shared with reads that may outlive the search, so it is only touched under its lock. */
  private class Found {
    var notes: List<Note> = emptyList()
    var next = 0
    var listMs = 0L
    val hits = ArrayList<Hit>()
    var read = 0
    var tooLarge = 0
    var failed = 0
    var unlisted = 0
  }

  suspend fun run(folder: String?, words: List<String>, terms: List<String>, limit: Int, milliseconds: Int): Map<String, Any?> {
    val start = System.nanoTime()
    val spent = { (System.nanoTime() - start) / 1_000_000 }
    val found = Found()
    val apart = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val inTime = try {
      val work = apart.async {
        val notes = notesBelow(folder, found)
        synchronized(found) {
          found.notes = notes
          found.listMs = spent()
        }
        coroutineScope { List(READERS) { async { readOn(found, words, terms) } }.awaitAll() }
      }
      withTimeoutOrNull(milliseconds.toLong()) { work.await() } != null
    } finally {
      apart.cancel()
      stop()
    }
    return synchronized(found) {
      val best = found.hits.sortedWith(compareByDescending<Hit> { it.score }.thenByDescending { it.note.entry.modified })
      mapOf(
        "hits" to best.take(limit).map { mapOf("path" to it.note.path, "id" to it.note.entry.id, "modified" to it.note.entry.modified, "line" to it.line) },
        "matched" to best.size,
        "notes" to found.notes.size,
        "read" to found.read,
        "tooLarge" to found.tooLarge,
        "failed" to found.failed,
        "unlisted" to found.unlisted,
        "timeUp" to !inTime,
        "listMs" to found.listMs,
        "ms" to spent()
      )
    }
  }

  private suspend fun notesBelow(folder: String?, found: Found): List<Note> = coroutineScope {
    val notes = ArrayList<Note>()
    val folders = ArrayDeque(listOf(folder to ""))
    var first = true
    while (folders.isNotEmpty()) {
      ensureActive()
      val (id, path) = folders.removeFirst()
      val inside = try {
        children(id)
      } catch (e: SecurityException) {
        throw e
      } catch (e: Exception) {
        // One folder that went away meanwhile does not end the search; the one asked for does.
        if (first) throw e
        synchronized(found) { found.unlisted++ }
        emptyList()
      }
      first = false
      for (entry in inside) {
        if (entry.name.startsWith(".")) continue
        if (entry.folder) folders.add(entry.id to "$path${entry.name}/")
        else if (entry.name.endsWith(".md", ignoreCase = true)) notes.add(Note(path + entry.name, entry))
      }
    }
    notes.sortedByDescending { it.entry.modified }
  }

  private suspend fun readOn(found: Found, words: List<String>, terms: List<String>) = coroutineScope {
    while (true) {
      ensureActive()
      val note = synchronized(found) { found.notes.getOrNull(found.next++) } ?: break
      val reading = if (note.entry.size > MAX_BYTES) Reading.TooLarge else text(note.entry)
      ensureActive()
      // A note that was not read can still be found by its name.
      val hit = look(note, (reading as? Reading.Text)?.text ?: "", words, terms)
      synchronized(found) {
        when (reading) {
          is Reading.Text -> found.read++
          Reading.TooLarge -> found.tooLarge++
          Reading.Failed -> found.failed++
        }
        if (hit != null) found.hits.add(hit)
      }
    }
  }

  /** A word found whole counts more than its parts, and the name more than a heading or the text. */
  private fun look(note: Note, body: String, words: List<String>, terms: List<String>): Hit? {
    val places = IntArray(words.size + terms.size)
    val sought = words + terms
    fun mark(text: String, place: Int): Int {
      var here = 0
      for (i in sought.indices) {
        if (!text.contains(sought[i])) continue
        here += if (i < words.size) 4 else 1
        if (place > places[i]) places[i] = place
      }
      return here
    }
    mark(note.path.lowercase(), 3)
    var line = ""
    var bestHere = 0
    for (raw in body.lineSequence()) {
      val here = mark(raw.lowercase(), if (raw.startsWith("#")) 2 else 1)
      if (here > bestHere) {
        bestHere = here
        line = raw
      }
    }
    val score = places.indices.sumOf { places[it] * (if (it < words.size) 4 else 1) }
    return if (score == 0) null else Hit(note, score, around(line, sought))
  }

  /** The part of a long line that holds the first match. */
  private fun around(line: String, sought: List<String>): String {
    if (line.length <= LINE) return line.trim()
    val lower = line.lowercase()
    val at = sought.firstNotNullOfOrNull { word -> lower.indexOf(word).takeIf { it >= 0 } } ?: 0
    var from = (at - LINE / 3).coerceIn(0, line.length - LINE)
    var to = from + LINE
    // Never half of a character that takes two places.
    if (Character.isLowSurrogate(line[from])) from++
    if (to < line.length && Character.isLowSurrogate(line[to])) to--
    return line.substring(from, to).trim()
  }

  companion object {
    const val MAX_BYTES = 1024 * 1024
    private const val READERS = 4
    private const val LINE = 200
  }
}
