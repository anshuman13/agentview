package no.pradhan.agentview.nativeapp.chat.waiting

import no.pradhan.agentview.nativeapp.chat.composer.attachMark
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Queued

// The messages the agent has not read, as a line above the box and on their own page. The desktop's chat/waiting runs
// the same cases (shared/fixtures/queue-strip.json).

enum class WaitingAction(val label: String, val icon: String) { Remove("Remove", "close"), SendNow("Send now", "send") }

data class WaitingMessage(
    val id: String,
    // As it was sent.
    val sent: String,
    // Without the marks of its files, or the first file's name when it is only files.
    val text: String,
    val files: List<String>,
    val actions: List<WaitingAction>,
    val sending: Boolean = false,
    // Written without a connection, so only the phone has it.
    val unsent: Boolean = false
) {
    val line get() = text.replace(SPACES, " ")
}

private val SPACES = Regex("""\s+""")
private val GAPS = Regex("""[ \t]{2,}""")
private val FILE = Regex("""\[(?:Image|File): ([^\]]+)]""")

private fun message(id: String, sent: String, actions: List<WaitingAction>): WaitingMessage {
    val files = FILE.findAll(sent).map { it.groupValues[1].substringAfterLast('/') }.toList()
    val text = sent.replace(FILE, " ").replace(GAPS, " ").trim()
    return WaitingMessage(id, sent, text.ifEmpty { files.firstOrNull().orEmpty() }, files, actions)
}

// One still on the phone, as the chat will show it.
val Queued.shown get() =
    (listOf(text) + files.map { attachMark(it.mime, it.name) }).filter { it.isNotEmpty() }.joinToString("\n")

// In the order sent, those still on the phone last.
// While the chat compacts there is no turn to stop, so Send now would do nothing.
fun waitingMessages(
    events: List<ChatEvent>,
    unsent: List<Queued> = emptyList(),
    compacting: Boolean = false
): List<WaitingMessage> {
    val queued = events.filter { it.kind == "user" && it.queued }.map { e ->
        val actions = listOfNotNull(
            WaitingAction.Remove.takeIf { e.removable },
            WaitingAction.SendNow.takeIf { !compacting }
        )
        message(e.id, e.text, if (e.sending) emptyList() else actions).copy(sending = e.sending)
    }
    return queued + unsent.map { message(it.id, it.shown, listOf(WaitingAction.Remove)).copy(unsent = true) }
}

// What they wait for, with their number when there are several. until is the time in words.
fun waitingLine(count: Int, held: Boolean, until: String?, compacting: Boolean): String {
    val what = if (count == 1) "Waiting" else "$count waiting"
    return when {
        count == 0 -> ""
        held && until != null -> "$what until $until"
        held -> "$what for Send now"
        compacting -> "$what for compacting to finish"
        // One that goes by itself needs no words.
        count == 1 -> ""
        else -> what
    }
}

fun unsentLine(count: Int) = if (count == 1) "Waiting to send" else "$count waiting to send"

// The line above the box.
fun waitingNext(messages: List<WaitingMessage>) = messages.firstOrNull()?.let { "Next: ${it.line}" }.orEmpty()

fun removedText(count: Int) = if (count == 1) "Message removed" else "$count messages removed"
