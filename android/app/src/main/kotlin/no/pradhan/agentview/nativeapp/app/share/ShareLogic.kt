package no.pradhan.agentview.nativeapp.app.share

import no.pradhan.agentview.nativeapp.app.shareChatText
import no.pradhan.agentview.nativeapp.net.KeptFile
import no.pradhan.agentview.nativeapp.net.Queued
import java.io.File

// The server refuses a larger one (server/src/http/body.ts).
const val MAX_FILE_BYTES = 100_000_000L

enum class FileState { Reading, Ready, Unreadable, TooLarge }

// A file another app shared. Ready is a copy on the phone, since the other app can take its own away.
data class SharedFile(
    val name: String,
    val mime: String,
    val state: FileState,
    val path: String = "",
    val uri: String = ""
) {
    // Why it cannot go, null when it can.
    val problem get() = when (state) {
        FileState.Unreadable -> "Cannot be read"
        FileState.TooLarge -> "Larger than 100 MB, so it cannot be sent"
        FileState.Reading, FileState.Ready -> null
    }
}

data class SharedItem(
    val text: String?,
    val subject: String? = null,
    val files: List<SharedFile> = emptyList(),
    val id: String = ""
) {
    // Nothing goes before every file is read or left out.
    val ready get() = files.all { it.state == FileState.Ready }
    val empty get() = files.isEmpty() && text.isNullOrBlank()

    fun with(got: SharedFile) =
        copy(files = files.map { if (it.state == FileState.Reading && it.uri == got.uri) got else it })

    fun without(f: SharedFile) = copy(files = files - f)
}

fun queuedShare(id: String, chat: String, mac: String, item: SharedItem, now: Long) = Queued(
    id,
    chat,
    shareChatText(item.subject, item.text),
    at = now,
    mac = mac,
    files = item.files.map { KeptFile(it.name, it.mime, it.path) },
    shared = true
)

// As it was on the page, to send it to another chat or leave it.
fun sharedAgain(q: Queued) = SharedItem(
    q.text,
    files = q.files.map {
        val state = if (File(it.path).canRead()) FileState.Ready else FileState.Unreadable
        SharedFile(it.name, it.mime, state, it.path)
    },
    id = q.id
)
