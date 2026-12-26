package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.tasks.NewTask

private val DELETED = mapOf<String, Any?>("deleted" to true)
private val STARTED = mapOf<String, Any?>("state" to "started")
private val UNDONE = mapOf<String, Any?>("state" to "undone")
private val NO_ITEM = mapOf<String, Any?>("item_id" to null)

// What the box and the thread write.
class ThreadOps(internal val store: CodexStore, private val now: () -> Long = System::currentTimeMillis) {
    // False when it was not saved.
    fun ask(text: String, profile: String) = store.add(newQuestion(text, profile, now()))

    fun stop(question: Row) {
        store.update(question, STOP)
    }

    fun askAgain(question: Row) {
        store.update(question, ASK_AGAIN)
    }

    // A typed task with its card; null when nothing was saved.
    fun addTask(new: NewTask, typed: String, profile: String): Message? {
        val task = store.capture(new.text, "open", profile, new.at, new.extra) ?: return null
        val card = newTaskCard(task, typed)
        store.add(card)
        return Message(card, task)
    }

    fun undo(m: Message) {
        m.task?.let { store.update(it, DELETED) }
        store.update(m.row, DELETED)
    }

    // A choice or typed text for a job that waits. False when it no longer waits, or it was not saved.
    fun answer(job: Row?, text: String): Boolean {
        val waits = job != null && store.current(job).str("state") == WAITING
        return waits && text.isNotBlank() && store.update(job, mapOf("answer" to text.trim()) + ASK_AGAIN)
    }

    // The job keeps the task's id, so it is offered once.
    fun makeTask(job: Row): Row? {
        val cur = store.current(job)
        val words = listOfNotNull(jobTitle(cur), cur.str("answer")?.trim()).joinToString("\n")
        val task = if (cur.str("item_id") == null) store.capture(words, "open", cur.profile) else null
        if (task != null) store.update(cur, mapOf("item_id" to task.id))
        return task
    }

    fun undoTask(job: Row, task: Row) {
        store.update(task, DELETED)
        store.update(job, NO_ITEM)
    }

    // Mordin saves the routine as it was proposed.
    fun start(proposal: Row) = canStart(store.current(proposal)) && store.update(proposal, STARTED)

    // Takes back what you just told Mordin; what it changed holds again.
    fun untell(told: Row) {
        store.update(told, UNDONE)
    }

    // The form made the routine, so Mordin saves none.
    fun startAs(proposal: Row, routine: Row): Boolean {
        if (!canStart(store.current(proposal)) || !store.add(routine)) return false
        return store.update(proposal, STARTED + ("item_id" to routine.id))
    }

    fun undoStart(proposal: Row, routine: Row) {
        store.update(routine, DELETED)
        store.update(proposal, NO_ITEM + ("state" to PROPOSED))
    }
}
