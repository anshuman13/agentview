package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.protocolJson

// Someone to ask before a reply goes out, from assistant/src/slack/truth.ts. The reply says `will` until the question
// was sent, and `did` after that. at is when it was sent.
@Serializable
data class AskFirst(
    val who: String,
    val question: String,
    val will: String,
    val did: String,
    val at: Long? = null
) {
    val label get() = "Ask $who first"
    val sending get() = "Asking $who"

    // "I asked Alan at 09:44, so the reply can say so."
    fun askedLine(now: Long) = at?.let {
        val day = if (ymd(it) == ymd(now)) "" else " on ${ymd(it)}"
        "I asked $who$day at ${clock(it)}, so the reply can say so."
    }
}

fun askFirstOf(row: Row): AskFirst? = row.str("ask_first")?.let {
    runCatching { protocolJson.decodeFromString(AskFirst.serializer(), it) }.getOrNull()
}
