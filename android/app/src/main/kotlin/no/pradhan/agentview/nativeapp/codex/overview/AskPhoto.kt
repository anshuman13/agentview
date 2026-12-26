package no.pradhan.agentview.nativeapp.codex.overview

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.composer.attachMark
import no.pradhan.agentview.nativeapp.codex.SendTo
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.sendFailure
import java.io.File
import java.util.UUID

// A photo in the box is a file on the phone until Send, and the text names it as [Image: photo-1a2b3c4d.jpg]. It goes
// first, then the words with its name on the Mac, so a photo that did not arrive leaves both in the box.

private const val JPEG = "image/jpeg"
private const val ID_CHARS = 8
private const val DAY_MS = 86_400_000L
private val KEPT = Regex("""\[Image: (photo-[0-9a-f]{$ID_CHARS}\.jpg)]""")

// failed is why `text` did not go.
data class AskSend(val busy: Boolean = false, val text: String = "", val failed: String? = null)

private class PhotoGone : Exception("The photo is no longer on the phone. Take it again.")

private val Hub.askFolder get() = File(app.noBackupFilesDir, "asked")

fun hasPhoto(text: String) = KEPT.containsMatchIn(text)

private fun namesIn(text: String) = KEPT.findAll(text).map { it.groupValues[1] }.toSet()

// The photo's mark, null when it could not be kept.
suspend fun Hub.keepAskPhoto(bytes: ByteArray): String? = attempt {
    withContext(Dispatchers.IO) {
        clearOld()
        val name = "photo-${UUID.randomUUID().toString().take(ID_CHARS)}.jpg"
        askFolder.mkdirs()
        File(askFolder, name).writeBytes(bytes)
        attachMark(JPEG, name)
    }
}.onFailure { notify("The photo could not be kept: ${it.message}") }.getOrNull()

// Photos whose text was deleted.
private fun Hub.clearOld() {
    val used = namesIn(codexDraft.value)
    val before = System.currentTimeMillis() - DAY_MS
    askFolder.listFiles().orEmpty().filter { it.name !in used && it.lastModified() < before }.forEach { it.delete() }
}

private suspend fun Hub.uploaded(text: String, to: SendTo): String {
    var out = text
    for (name in namesIn(text)) {
        val file = File(askFolder, name)
        if (!file.canRead()) throw PhotoGone()
        val there = if (to == SendTo.Answer) api.jobPhoto(file, JPEG) else api.paste(name, JPEG, file)
        out = out.replace(attachMark(JPEG, name), attachMark(JPEG, there))
    }
    return out
}

// go sends the words, and says why when it could not.
fun Hub.sendWithPhotos(text: String, to: SendTo, go: suspend (String) -> String?) {
    if (askSend.value.busy) return
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    askSend.value = AskSend(busy = true)
    viewModelScope.launch {
        val failed = attempt { go(uploaded(text, to)) }.getOrElse { sendFailure(it as? Exception ?: throw it).text }
        askSend.value = AskSend(text = text, failed = failed)
        if (failed == null) forgetSent(text)
    }
}

// What was typed meanwhile stays.
private suspend fun Hub.forgetSent(text: String) {
    val names = namesIn(text)
    val left = codexDraft.value.removePrefix(text)
    setCodexDraft(names.fold(left) { t, n -> t.replace(attachMark(JPEG, n), "") }.trimStart())
    withContext(Dispatchers.IO) { names.forEach { File(askFolder, it).delete() } }
}
