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

// Who to ask before this reply goes, null once asked or when the text no longer says that you will. The desktop has the
// same in hub/home/ask_first.rs; both run shared/fixtures/ask-first.json.
fun toAsk(row: Row, reply: String): AskFirst? =
    askFirstOf(row)?.takeIf { canReply(row) && it.at == null && it.will in reply }

// The line under a reply that says you asked.
fun askedUnder(row: Row, reply: String, now: Long): String? =
    askFirstOf(row)?.takeIf { it.did in reply }?.askedLine(now)

fun askFirstOf(row: Row): AskFirst? = row.str("ask_first")?.let {
    runCatching { protocolJson.decodeFromString(AskFirst.serializer(), it) }.getOrNull()
}
