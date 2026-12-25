package no.pradhan.agentview.nativeapp.sessions

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.app.editPreview
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.holdAnswer
import no.pradhan.agentview.nativeapp.chat.composer.decidedLine
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.net.permissionCmd

// What Deny and Allow on a row or a card answer: one request of one chat, with all of what it would run or change.
data class RowAsk(val chat: String, val id: String, val title: String, val subject: String)

private const val FITS_CHARS = 180
private const val FITS_LINES = 4
private const val PLAN = "ExitPlanMode"

// Only a plain permission that a row can show in full. Everything else (a question, a plan, one that asks twice, a long
// command) is answered in the chat.
fun LiveChat.rowAsk(readOnly: Boolean): RowAsk? {
    val p = asked as? Pending.Permission ?: return null
    val plain = !readOnly && !p.confirmFirst && p.toolName != PLAN && p.title.isNotBlank()
    val asks = subjectOf(p)
    val subject = listOf(p.detail.takeIf { it != p.title }.orEmpty(), asks.orEmpty()).filter { it.isNotBlank() }
        .joinToString("\n")
    val fits = asks != null && p.title.length + subject.length <= FITS_CHARS &&
        subject.lines().size <= FITS_LINES
    return if (plain && fits) RowAsk(id, p.id, p.title, subject) else null
}

private fun JsonElement.shown() = (this as? JsonPrimitive)?.contentOrNull ?: toString()

// An edit with its changed lines, null when they do not all show; the command of a shell with what else it asks for;
// else every field of the input.
private fun subjectOf(p: Pending.Permission): String? {
    val edit = editPreview(p)
    if (edit != null) return "${edit.title}\n${edit.detail}".trimEnd().takeIf { edit.complete }
    val command = p.input["command"]?.takeIf { p.toolName == "Bash" }
    val said = if (command == null) emptySet() else setOf("command", "description", "timeout")
    val rest = p.input.filterKeys { it !in said }.map { (k, v) -> "$k: ${v.shown()}" }
    return (listOfNotNull(command?.shown()) + rest).joinToString("\n")
}

// Whether the chat still waits for this answer, checked at the tap: it may have been answered elsewhere since.
fun stillAsks(live: List<LiveChat>, ask: RowAsk) = live.any { it.id == ask.chat && it.asked?.id == ask.id }

fun Hub.answerAsk(ask: RowAsk, allow: Boolean) {
    if (stillAsks(store.state.value.live, ask)) {
        holdAnswer(ask.id, ask.chat, decidedLine("", ask.title, allow), permissionCmd(ask.id, allow))
    } else {
        notify("Already answered")
    }
}

// What a chat that needs you asks, in words; the chat has the rest of a long one.
fun LiveChat.askText(): String = when (val a = asked) {
    is Pending.Question -> a.questions.firstOrNull()?.question.orEmpty()
    is Pending.Permission -> if (a.toolName == PLAN) "Plan to approve" else a.title
    // The last round of a build that drew a design says what it drew, not that it waits for you.
    null -> run?.why?.takeIf { asksDesign(run) } ?: run?.line ?: run?.why ?: ask.orEmpty()
}.trim().cutAt(ASK_CHARS)

private const val ASK_CHARS = 240
private const val LINE_CHARS = 32

// The first line of the text, cut so that the project after it still shows, also with large text; whole at scale 0.
fun shortLine(text: String, scale: Float = 1f): String =
    text.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty().trim()
        .let { if (scale == 0f) it else it.cutAt((LINE_CHARS / scale).toInt()) }

private fun String.cutAt(max: Int): String {
    if (length <= max) return this
    val cut = take(max)
    return cut.substringBeforeLast(' ', cut).trimEnd(',', '.', ':', ';') + "…"
}
