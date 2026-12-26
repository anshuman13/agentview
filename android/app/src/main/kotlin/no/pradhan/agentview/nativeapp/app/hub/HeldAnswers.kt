package no.pradhan.agentview.nativeapp.app.hub

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.codex.UNDO_SECONDS
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.sendFailure
import okhttp3.OkHttpClient

private const val UNDO_MS = UNDO_SECONDS * 1_000L

// How long the line stays once the answer is out, for the server to take the card away.
private const val SETTLE_MS = 2_000L

// line says what you answered. Undo is there until it is sent.
data class HeldAnswer(val line: String, val sent: Boolean = false)

// What else an answer does: `sent` once it has arrived, `back` when its card is there again. With `quiet` the card says
// itself what went wrong (`wrong`).
class HeldDoes(val quiet: Boolean = false, val back: () -> Unit = {}, val sent: () -> Unit = {})

// The answers you gave to an agent, by the id of what asked. Each goes out after the seconds of its Undo. One that does
// not arrive leaves its place to the card again.
class HeldAnswers(private val scope: CoroutineScope, private val say: (String) -> Unit) {
    private class Wait(val chat: String, val does: HeldDoes) {
        val now = CompletableDeferred<Unit>()
        val out = CompletableDeferred<Unit>()
        var job: Job? = null
    }

    private val shown = mutableStateMapOf<String, HeldAnswer>()
    private val waits = LinkedHashMap<String, Wait>()
    private val failed = mutableStateMapOf<String, String>()

    fun of(key: String): HeldAnswer? = shown[key]

    // Why the last answer did not arrive.
    fun wrong(key: String): String? = failed[key]

    // send returns what went wrong, null when the answer arrived.
    fun hold(key: String, chat: String, line: String, send: suspend () -> String?, does: HeldDoes = HeldDoes()) {
        if (key in shown) return
        val wait = Wait(chat, does)
        failed.remove(key)
        shown[key] = HeldAnswer(line)
        waits[key] = wait
        wait.job = scope.launch {
            withTimeoutOrNull(UNDO_MS) { wait.now.await() }
            shown[key] = HeldAnswer(line, sent = true)
            val wrong = send()
            waits.remove(key)
            wait.out.complete(Unit)
            if (wrong == null) {
                does.sent()
                delay(SETTLE_MS)
            } else {
                failed[key] = wrong
                does.back()
                if (!does.quiet) say(wrong)
            }
            shown.remove(key)
        }
    }

    fun undo(key: String) {
        if (shown[key]?.sent != false) return
        val wait = waits.remove(key)
        wait?.job?.cancel()
        shown.remove(key)
        wait?.does?.back?.invoke()
    }

    // What comes after an answer in the same chat waits until the answer is there.
    suspend fun sendNow(chat: String) = waits.values.filter { it.chat == chat }.forEach {
        it.now.complete(Unit)
        it.out.await()
    }

    fun sendAll() = waits.values.toList().forEach { it.now.complete(Unit) }

    // For a chat that was stopped or closed.
    fun drop(chat: String) = waits.filterValues { it.chat == chat }.keys.toList().forEach(::undo)
}

// The answer goes to the Mac you gave it on, also when another one is in use by then.
internal fun holdOn(mac: String, client: OkHttpClient, send: suspend (Api) -> Unit): suspend () -> String? = {
    attempt { send(Api({ mac }, client)) }.exceptionOrNull()?.let { sendFailure(it).text }
}
