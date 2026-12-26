package no.pradhan.agentview.nativeapp.app.share

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import no.pradhan.agentview.nativeapp.net.KeptFile
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.URLConnection

private const val DAY_MS = 86_400_000L

fun shareFolder(context: Context) = File(context.filesDir, "shared")

private class Named(val name: String?, val size: Long)

private fun ContentResolver.named(uri: Uri): Named = runCatching {
    query(uri, null, null, null, null)?.use { c ->
        if (!c.moveToFirst()) return@use null
        val name = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        val size = c.getColumnIndex(OpenableColumns.SIZE)
        Named(
            if (name >= 0) c.getString(name) else null,
            if (size >= 0 && !c.isNull(size)) c.getLong(size) else 0
        )
    }
}.getOrNull() ?: Named(null, 0)

// Copies the file to `to`, unless it cannot be read or is too large. A provider that tells no size is stopped at the
// limit.
fun keepFile(context: Context, uri: Uri, to: File, max: Long = MAX_FILE_BYTES): SharedFile {
    val r = context.contentResolver
    val named = r.named(uri)
    val type = runCatching { r.getType(uri) }.getOrNull()
    val mime = type ?: URLConnection.guessContentTypeFromName(named.name.orEmpty()) ?: "application/octet-stream"
    // A bracket would end the file's mark in the message.
    val name = named.name?.replace(Regex("[\\[\\]]"), "_")?.ifBlank { null }
        ?: "shared.${mime.substringAfter('/').substringBefore('+')}"
    val state = when {
        named.size > max -> FileState.TooLarge
        else -> runCatching { r.openInputStream(uri)?.use { copyTo(it, to, max) } }.getOrNull() ?: FileState.Unreadable
    }
    if (state != FileState.Ready) to.delete()
    return SharedFile(name, mime, state, to.path, uri.toString())
}

private fun copyTo(from: InputStream, to: File, max: Long): FileState {
    val folder = to.parentFile
    if (folder?.isDirectory == false && !folder.mkdirs()) throw IOException("No room for the file")
    var size = 0L
    to.outputStream().use { out ->
        val buf = ByteArray(DEFAULT_BUFFER_SIZE)
        while (size <= max) {
            val n = from.read(buf)
            if (n < 0) return FileState.Ready
            size += n
            out.write(buf, 0, n)
        }
    }
    return FileState.TooLarge
}

fun forget(paths: List<String>) = paths.forEach {
    val f = File(it)
    f.delete()
    // Only an empty folder goes.
    f.parentFile?.delete()
}

// Files of a page that was still open when Android stopped the app. A day old, so none of a page open now.
fun clearLeft(context: Context, waiting: List<KeptFile>, now: Long = System.currentTimeMillis()) {
    val kept = waiting.mapNotNull { File(it.path).parentFile }.toSet()
    shareFolder(context).listFiles().orEmpty()
        .filter { it !in kept && now - it.lastModified() > DAY_MS }
        .forEach { it.deleteRecursively() }
}
