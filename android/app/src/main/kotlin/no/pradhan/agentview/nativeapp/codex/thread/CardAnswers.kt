package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.sessions.RowAsk
import no.pradhan.agentview.nativeapp.sessions.answerAsk

// Answers a chat from its card. The next card comes up at once, and the line over it has the Undo.

// More, or longer ones, do not fit beside Later.
private const val CHOICES = 2
private const val CHOICE_CHARS = 16

// The one question that a press on its answer settles.
fun LiveChat.pickOf(readOnly: Boolean): Ask? = (asked as? Pending.Question)?.questions?.singleOrNull()?.takeIf { q ->
    !readOnly && !q.multiSelect && q.options.size in 1..CHOICES &&
        q.options.all { it.label.length <= CHOICE_CHARS && it.preview == null }
}

// "After 2 years" goes on in a sentence; "ISO dates" keeps its capitals.
private fun lower(text: String) =
    if (text.getOrNull(1)?.isUpperCase() == true) text else text.replaceFirstChar(Char::lowercase)

private fun Hub.sayHeld(id: String, line: String? = null) {
    val held = answers.of(id) ?: return
    replies.last.say(line ?: held.line, { answers.undo(id) }) { answers.of(id)?.sent == false }
}

internal fun Hub.answerCard(ask: RowAsk, allow: Boolean) {
    answerAsk(ask, allow)
    sayHeld(ask.id)
}

internal fun Hub.pickCard(chat: LiveChat, option: String) {
    val id = chat.asked?.id ?: return
    val question = chat.pickOf(readOnly)?.question ?: return
    if (store.state.value.live.any { it.id == chat.id && it.asked?.id == id }) {
        answer(id, mapOf(question to option), chat.id)
        sayHeld(id, "${chatName(chat)} goes on: ${lower(option)}")
    } else {
        replies.last.say("Already answered")
    }
}
