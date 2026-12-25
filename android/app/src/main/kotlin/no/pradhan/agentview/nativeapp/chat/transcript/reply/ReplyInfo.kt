package no.pradhan.agentview.nativeapp.chat.transcript.reply

import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.ReadAloud

// A turn's final reply and what can be done with it: `answer` when it can be copied and read, the prompt you go
// back to, and whether the chat can fork.
internal class ReplyInfo(
    val item: Item.Assistant,
    val answer: Boolean,
    val rewind: Item.User?,
    val fork: Boolean,
    val aloud: ReadAloud?
) {
    val text = item.text.trim()
    val reading get() = aloud?.reading == item.id
    fun read() = aloud?.toggle(item.id, text)
}
