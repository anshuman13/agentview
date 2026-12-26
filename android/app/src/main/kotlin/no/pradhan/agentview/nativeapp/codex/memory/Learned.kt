package no.pradhan.agentview.nativeapp.codex.memory

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.chatOf
import no.pradhan.agentview.nativeapp.net.ChatEvent

internal const val ASKS = "May every new chat remember this?"
internal const val KEPT = "Remembered."
internal const val KEPT_OVER = "Remembered. It replaces an older one."

// A memory the chat's newest turn led to: `saved` at once, or waiting for your OK.
data class Learned(val fact: Row, val saved: Boolean) {
    val head get() = when {
        !saved -> ASKS
        fact.str("replaces").isNullOrEmpty() -> KEPT
        else -> KEPT_OVER
    }
}

// What a chat learned since its newest turn began, oldest first; `turn` is null while a turn runs. Checked by
// shared/fixtures/chat-learned.json, which the desktop runs too.
fun chatLearned(facts: List<Row>, chat: String, turn: Long?): List<Learned> {
    if (turn == null) return emptyList()
    return facts.filter { f ->
        !f.deleted && f.str("page_id").isNullOrEmpty() && f.str("superseded_by").isNullOrEmpty() &&
            (f.long("at") ?: 0L) > turn && chatOf(f) == chat
    }.mapNotNull { f ->
        when (f.str("state") ?: "live") {
            "live" -> if (savedAtOnce(f)) Learned(f, true) else null
            "proposed" -> Learned(f, false)
            else -> null
        }
    }.sortedBy { it.fact.long("at") ?: 0L }
}

// When your message that began the newest turn was sent. A turn longer than the held page began before its first event.
fun turnStartAt(events: List<ChatEvent>): Long? =
    (events.lastOrNull { it.kind == "user" && it.parent == null && !it.queued } ?: events.firstOrNull())?.at
