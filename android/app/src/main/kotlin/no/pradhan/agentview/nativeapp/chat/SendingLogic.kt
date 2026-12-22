package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ServerMessage

// How long a prompt waits for the server before its row says so.
const val LATE_AFTER_MS = 2000L

// A chat read again this long after the server took a prompt has it, unless the prompt was lost.
private const val LOST_AFTER_MS = 2000L

// A prompt drawn before the server has it, and when the server answered that it does. It stands after the held events
// of its chat until the server's event with the same id comes; the desktop's `store/sending.rs` runs the same cases
// (shared/fixtures/sent-message.json).
data class Outgoing(val chat: String, val event: ChatEvent, val takenAt: Long? = null)

// The outgoing prompts without those the server's message settles.
fun heard(outgoing: List<Outgoing>, m: ServerMessage, shown: String, now: Long): List<Outgoing> = when {
    outgoing.isEmpty() -> outgoing
    m is ServerMessage.Event -> outgoing.filterNot {
        it.chat == shown && (it.event.id == m.event.id || it.event.id == m.event.unsent)
    }
    m is ServerMessage.Init -> outgoing.filterNot { o ->
        o.chat == m.chatId &&
            (m.events.any { it.id == o.event.id } || (o.takenAt != null && now - o.takenAt > LOST_AFTER_MS))
    }
    else -> outgoing
}

fun lifted(events: List<ChatEvent>): List<ChatEvent> =
    if (events.lastOrNull()?.sending == true) events.dropLastWhile { it.sending } else events

// The state with `outgoing`, whose prompts of the shown chat are the last events.
fun StoreState.drawn(outgoing: List<Outgoing>): StoreState {
    val held = lifted(events)
    val own = outgoing.filter { it.chat == shownId }.map { it.event }
    return copy(events = if (own.isEmpty()) held else held + own, outgoing = outgoing)
}
