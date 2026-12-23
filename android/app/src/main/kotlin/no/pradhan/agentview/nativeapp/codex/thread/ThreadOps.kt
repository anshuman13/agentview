package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row

private val DELETED = mapOf<String, Any?>("deleted" to true)

// What the box and the thread write.
class ThreadOps(private val store: CodexStore, private val now: () -> Long = System::currentTimeMillis) {
    // False when it was not saved.
    fun ask(text: String, profile: String) = store.add(newQuestion(text, profile, now()))

    fun stop(question: Row) {
        store.update(question, STOP)
    }

    fun askAgain(question: Row) {
        store.update(question, ASK_AGAIN)
    }

    // A typed task with its card; null when nothing was saved.
    fun addTask(text: String, profile: String, at: Long?): Message? {
        val task = store.capture(text, "open", profile, at) ?: return null
        val card = newTaskCard(task)
        store.add(card)
        return Message(card, task)
    }

    fun undo(m: Message) {
        m.task?.let { store.update(it, DELETED) }
        store.update(m.row, DELETED)
    }
}
