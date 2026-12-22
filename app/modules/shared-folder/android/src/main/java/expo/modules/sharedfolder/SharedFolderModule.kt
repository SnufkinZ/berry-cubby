package expo.modules.sharedfolder

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.security.MessageDigest

/** Refused by Android: the user took the grant back, or it never covered this file. */
internal class NoAccessException(cause: Throwable) : CodedException("ERR_FOLDER_ACCESS", "The folder may no longer be used", cause)
internal class MissingException(cause: Throwable?) : CodedException("ERR_FOLDER_MISSING", "The file or folder is not there", cause)
internal class NameException : CodedException("ERR_FOLDER_NAME", "The name is taken or cannot be used", null)
internal class NotTextException(cause: Throwable) : CodedException("ERR_FOLDER_NOT_TEXT", "The file is not UTF-8 text", cause)
internal class TooLargeException : CodedException("ERR_FOLDER_TOO_LARGE", "The file is too large", null)
internal class NotEmptyException : CodedException("ERR_FOLDER_NOT_EMPTY", "The folder still holds something", null)

/** The code names the kind of failure; the message may hold a file's name. */
internal class FailedException(cause: Exception) : CodedException("ERR_FOLDER_FAILED_${cause.javaClass.simpleName}", cause.message, cause)

/**
 * A folder of shared storage the user picked (docs/in_process/plan_obsidian.md
 * §7). It only does what it is told; which paths and files may be touched is
 * decided above it, in TypeScript. Everything runs off the main thread.
 */
class SharedFolderModule : Module() {
  private val resolver: ContentResolver
    get() = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).contentResolver

  private val texts = TextCache()

  override fun definition() = ModuleDefinition {
    Name("SharedFolder")

    /** Whether the grant still holds, the folder's name (null when it is gone), and what tells it from any other. */
    AsyncFunction("state") Coroutine { tree: String ->
      withContext(Dispatchers.IO) {
        val uri = Uri.parse(tree)
        val held = resolver.persistedUriPermissions.filter { isTree(it.uri, uri) }
        val name = try {
          documents(DocumentsContract.buildDocumentUriUsingTree(uri, rootId(uri))).firstOrNull()?.name
        } catch (e: Exception) {
          null
        }
        mapOf("read" to held.any { it.isReadPermission }, "write" to held.any { it.isWritePermission }, "name" to name, "identity" to identity(uri))
      }
    }

    /** What lies directly in a folder; the picked one itself when `folder` is null. */
    AsyncFunction("list") Coroutine { tree: String, folder: String? ->
      reaching { children(Uri.parse(tree), folder).map { it.toMap() } }
    }

    /** The whole text with a hash of its bytes. */
    AsyncFunction("readText") Coroutine { tree: String, id: String, maxBytes: Int ->
      reaching {
        val bytes = bytesOf(Uri.parse(tree), id, maxBytes) ?: throw TooLargeException()
        mapOf("text" to decoded(bytes), "rev" to hash(bytes))
      }
    }

    /** Replaces the whole text. `wt` cuts off what a longer earlier text would leave behind; `w` need not. */
    AsyncFunction("writeText") Coroutine { tree: String, id: String, text: String ->
      reaching {
        val uri = Uri.parse(tree)
        val out = resolver.openOutputStream(documentUri(uri, id), "wt") ?: throw MissingException(null)
        try {
          out.use { it.write(text.toByteArray(Charsets.UTF_8)) }
        } finally {
          texts.forget(identity(uri), id)
        }
      }
    }

    AsyncFunction("createFile") Coroutine { tree: String, folder: String?, name: String ->
      // With this type the provider keeps the name as it is; `text/markdown` may get a second ending.
      reaching { create(Uri.parse(tree), folder, "application/octet-stream", name).toMap() }
    }

    AsyncFunction("createFolder") Coroutine { tree: String, folder: String?, name: String ->
      reaching { create(Uri.parse(tree), folder, Document.MIME_TYPE_DIR, name).toMap() }
    }

    /** A file or an empty folder. Android itself would take a full one with everything in it. */
    AsyncFunction("remove") Coroutine { tree: String, id: String ->
      reaching {
        val uri = Uri.parse(tree)
        val target = documentUri(uri, id)
        val entry = documents(target).firstOrNull() ?: throw MissingException(null)
        if (entry.folder && children(uri, id).isNotEmpty()) throw NotEmptyException()
        texts.forget(identity(uri), id)
        if (!DocumentsContract.deleteDocument(resolver, target)) throw IOException("Not deleted")
      }
    }

    /** `words` as they were typed, `terms` as they are looked for; both lowercased. */
    AsyncFunction("search") Coroutine { tree: String, folder: String?, words: List<String>, terms: List<String>, limit: Int, milliseconds: Int ->
      reaching {
        val uri = Uri.parse(tree)
        val signal = CancellationSignal()
        NoteSearch(
          children = { id -> children(uri, id, signal) },
          text = { note -> textOf(uri, note, signal) },
          stop = signal::cancel
        ).run(folder, words, terms, limit, milliseconds)
      }
    }

    /** Gives the grant back to Android. */
    AsyncFunction("release") Coroutine { tree: String ->
      withContext(Dispatchers.IO) {
        texts.clear()
        val uri = Uri.parse(tree)
        for (held in resolver.persistedUriPermissions.filter { isTree(it.uri, uri) }) {
          val flags = (if (held.isReadPermission) Intent.FLAG_GRANT_READ_URI_PERMISSION else 0) or
            (if (held.isWritePermission) Intent.FLAG_GRANT_WRITE_URI_PERMISSION else 0)
          resolver.releasePersistableUriPermission(held.uri, flags)
        }
      }
    }
  }

  private suspend fun <T> reaching(work: suspend () -> T): T = withContext(Dispatchers.IO) {
    try {
      work()
    } catch (e: SecurityException) {
      throw NoAccessException(e)
    } catch (e: FileNotFoundException) {
      throw MissingException(e)
    } catch (e: IllegalArgumentException) {
      // How a provider in another process reports a missing file.
      throw MissingException(e)
    } catch (e: CodedException) {
      throw e
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      throw FailedException(e)
    }
  }

  /** What tells one picked folder from another, whichever provider it comes from. */
  private fun identity(tree: Uri) = "${tree.authority}/${rootId(tree)}"

  private fun rootId(tree: Uri): String = DocumentsContract.getTreeDocumentId(tree)

  /** The picker's address and the one kept in JavaScript may differ by a slash. */
  private fun isTree(held: Uri, tree: Uri) =
    DocumentsContract.isTreeUri(held) && identity(held) == identity(tree)

  private fun documentUri(tree: Uri, id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)

  private fun children(tree: Uri, folder: String?, signal: CancellationSignal? = null): List<Entry> =
    documents(DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder ?: rootId(tree)), signal)

  /** One query brings every property of every row. */
  private fun documents(uri: Uri, signal: CancellationSignal? = null): List<Entry> {
    val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE)
    val cursor = resolver.query(uri, columns, null, null, null, signal) ?: throw MissingException(null)
    return cursor.use {
      val found = ArrayList<Entry>(it.count)
      while (it.moveToNext()) {
        val id: String = it.getString(0) ?: continue
        val name: String = it.getString(1) ?: continue
        found.add(Entry(id, name, it.getString(2) == Document.MIME_TYPE_DIR, if (it.isNull(3)) 0 else it.getLong(3), if (it.isNull(4)) 0 else it.getLong(4)))
      }
      found
    }
  }

  private fun create(tree: Uri, folder: String?, type: String, name: String): Entry {
    val made = DocumentsContract.createDocument(resolver, documentUri(tree, folder ?: rootId(tree)), type, name) ?: throw NameException()
    val entry = documents(made).firstOrNull() ?: throw MissingException(null)
    if (entry.name != name) {
      // The name was taken or had to be changed, so the provider chose another. That one is ours to take away.
      DocumentsContract.deleteDocument(resolver, made)
      throw NameException()
    }
    return entry
  }

  /** Null when it holds more than `max`. */
  private fun bytesOf(tree: Uri, id: String, max: Int): ByteArray? =
    (resolver.openInputStream(documentUri(tree, id)) ?: throw MissingException(null)).use { upTo(it, max) }

  private fun upTo(from: InputStream, max: Int, signal: CancellationSignal? = null): ByteArray? {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(64 * 1024)
    while (true) {
      signal?.throwIfCanceled()
      val n = from.read(buffer)
      if (n < 0) return out.toByteArray()
      if (out.size() + n > max) return null
      out.write(buffer, 0, n)
    }
  }

  private fun decoded(bytes: ByteArray): String = try {
    Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
  } catch (e: CharacterCodingException) {
    throw NotTextException(e)
  }

  private fun hash(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun textOf(tree: Uri, note: Entry, signal: CancellationSignal): Reading {
    val where = identity(tree)
    texts.get(where, note)?.let { return Reading.Text(it) }
    val begun = texts.age
    return try {
      val file = resolver.openFileDescriptor(documentUri(tree, note.id), "r", signal) ?: return Reading.Failed
      val bytes = ParcelFileDescriptor.AutoCloseInputStream(file).use { upTo(it, NoteSearch.MAX_BYTES, signal) } ?: return Reading.TooLarge
      val text = bytes.toString(Charsets.UTF_8)
      texts.put(where, note, text, bytes.size.toLong(), begun)
      Reading.Text(text)
    } catch (e: SecurityException) {
      throw e
    } catch (e: Exception) {
      Reading.Failed
    }
  }
}
