package no.pradhan.agentview.nativeapp.sessions

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import no.pradhan.agentview.nativeapp.app.editPreview
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deny
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.asked

// The permission a row or a card asks for: one request of one chat, with what it would run or change. allow: it can be
// allowed there. Else it has Open instead, and `subject` may be cut.
data class RowAsk(val chat: String, val id: String, val title: String, val subject: String, val allow: Boolean = true)

private const val FITS_CHARS = 180
private const val FITS_LINES = 4
private const val PLAN = "ExitPlanMode"

// Null for a question or a plan, which the chat answers. Allow is only for a permission a row can show in full and that
// can be undone.
fun LiveChat.rowAsk(readOnly: Boolean): RowAsk? {
    val p = (asked as? Pending.Permission)?.takeIf { !readOnly && it.toolName != PLAN && it.title.isNotBlank() }
        ?: return null
    val edit = editPreview(p)
    val asks = edit?.text ?: inputOf(p)
    // An edit says its file itself.
    val about = p.detail.lines().filterNot { it == p.title || edit?.title?.startsWith(it) == true }.joinToString("\n")
    val subject = listOf(about, asks).filter { it.isNotBlank() }.joinToString("\n")
    val room = FITS_CHARS - p.title.length
    val fits = edit?.complete != false && subject.length <= room && subject.lines().size <= FITS_LINES
    val shown = if (fits) subject else cutTo(subject, room)
    return RowAsk(id, p.id, p.title, shown, allow = fits && !p.readFirst)
}

private fun cutTo(subject: String, room: Int): String {
    val lines = subject.lines().take(FITS_LINES).joinToString("\n")
    return if (lines.length > room) lines.cutAt(room) else "$lines…"
}

private fun JsonElement.shown() = (this as? JsonPrimitive)?.contentOrNull ?: toString()

// The command of a shell with what else it asks for, or every field of the input.
private fun inputOf(p: Pending.Permission): String {
    val command = p.input["command"]?.takeIf { p.toolName == "Bash" }
    val said = if (command == null) emptySet() else setOf("command", "description", "timeout")
    val rest = p.input.filterKeys { it !in said }.map { (k, v) -> "$k: ${v.shown()}" }
    return (listOfNotNull(command?.shown()) + rest).joinToString("\n")
}

// Whether the chat still waits for this answer, checked at the tap: it may have been answered elsewhere since.
fun stillAsks(live: List<LiveChat>, ask: RowAsk) = live.any { it.id == ask.chat && it.asked?.id == ask.id }

fun Hub.answerAsk(ask: RowAsk, allow: Boolean) {
    if (stillAsks(store.state.value.live, ask)) {
        if (allow) permission(ask.id, true, chat = ask.chat) else deny(ask.id, ask.chat)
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
