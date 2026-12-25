package no.pradhan.agentview.nativeapp.app.share

import android.net.Uri
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.drawnPrompt
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.app.hub.showTranscript
import no.pradhan.agentview.nativeapp.app.macName
import no.pradhan.agentview.nativeapp.chat.waiting.shown
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.SendFailure
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.travel.travel
import java.io.File
import java.util.UUID

internal val Hub.macInUse get() = macName(knownMacs(), origin.value)

// Opens the page and copies the files to the phone meanwhile.
fun Hub.receive(text: String?, subject: String?, uris: List<Uri>) {
    val id = UUID.randomUUID().toString()
    val reading = uris.map { SharedFile("", "", FileState.Reading, uri = it.toString()) }
    shared.value = SharedItem(text, subject, reading, id)
    viewModelScope.launch(Dispatchers.IO) {
        uris.forEachIndexed { i, uri -> show(id, keepFile(app, uri, File(File(shareFolder(app), id), "$i"))) }
    }
}

private fun Hub.show(id: String, got: SharedFile) {
    val now = shared.updateAndGet { s -> if (s?.id == id) s.with(got) else s }
    // The page was closed meanwhile.
    if (now?.id != id) forget(listOf(got.path))
}

// Closed without sending.
fun Hub.dropShared() {
    val item = shared.value ?: return
    shared.value = null
    forget(item.files.map { it.path }.filter { it.isNotEmpty() })
}

// The words and the files wait together on the phone until the Mac has them, also when it answers now. False when
// nothing was kept, so the page stays.
fun Hub.shareToChat(chat: String, item: SharedItem): Boolean {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return false
    }
    val q = queuedShare(UUID.randomUUID().toString(), chat, origin.value, item, System.currentTimeMillis())
    val kept = outbox.add(q)
    if (kept) goesOut(q) else notify("Too many unsent messages")
    return kept
}

private fun Hub.goesOut(q: Queued) {
    ShareJob.arm(app)
    open(q.chat)
    showTranscript(q.chat)
    if (connected.value) flushOutbox() else notify("Waits for $macInUse") { takeBackShared(q.id) }
    link.value = DeepLink(chat = q.chat)
}

// Back on the page with its files. Nothing when it was just sent.
fun Hub.takeBackShared(id: String) {
    val q = outbox.take(id) ?: return
    shared.value = sharedAgain(q)
}

internal suspend fun Hub.sendShared(q: Queued, running: Boolean): SendFailure? {
    val err = outbox.deliver(q, Api({ q.mac }, client))
    if (err == null && q.mac == origin.value && outbox.has(q.id)) {
        store.send(q.chat, drawnPrompt(q.id, q.shown, running, false, false))
        store.sent(q.id)
    }
    // A refused one goes back to its page, so nothing of it is lost. It waits while another one is open there.
    val back = err?.refused == true && shared.compareAndSet(null, sharedAgain(q))
    return err?.copy(refused = back)
}

// Receipts that could not be added are back on the page.
fun Hub.shareToTravel(item: SharedItem) {
    if (readOnly) {
        notify(READ_ONLY_SENT)
        return
    }
    viewModelScope.launch {
        val left = ArrayList<SharedFile>()
        var trip = ""
        for (f in item.files) {
            attempt { travel.addReceipt(f.name, f.mime, File(f.path)) }
                .onSuccess {
                    trip = it.tripId
                    withContext(Dispatchers.IO) { forget(listOf(f.path)) }
                }
                .onFailure {
                    left += f
                    notify("Receipt not added: ${it.message}")
                }
        }
        if (left.isNotEmpty()) shared.compareAndSet(null, item.copy(files = left))
        val added = item.files.size - left.size
        if (added == 0) return@launch
        val name = attempt { travel.travel().trips.firstOrNull { it.id == trip }?.name }
            .getOrNull() ?: "a trip"
        notify(if (added == 1) "Receipt added to $name" else "$added receipts added to $name")
        if (left.isEmpty()) link.value = DeepLink(page = "travel")
    }
}
