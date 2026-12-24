package no.pradhan.agentview.nativeapp.codex.board

import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK

// Make, rename, move and delete projects. A project is its cards' group_name; its row, made when something about it has
// to be kept, holds its summary and its place.
class ProjectActions(
    private val store: CodexStore,
    private val say: (String, (() -> Unit)?) -> Unit,
) {
    private val rows get() = projectRows(store.state.value.items)

    private fun rowOf(name: String) = rows.filter { projectOf(it.title) == name }
        .minWithOrNull(compareBy({ it.boardOrder ?: 0.0 }, { it.madeAt }))

    // Every card of a project, also its subtasks.
    private fun cardsOf(name: String) =
        store.state.value.items.filter { it.status == CARD && !it.deleted && projectOf(it.groupName) == name }

    private fun taken(name: String) = rowOf(name) != null || boardCards(cardsOf(name)).isNotEmpty()

    // Writes a project's row. One that only its cards name gets it now, after the others.
    private fun keep(name: String, values: Map<String, Any?>): Boolean {
        rowOf(name)?.let { return store.update(it, values) }
        val last = rows.mapNotNull { it.boardOrder }.maxOrNull() ?: 0.0
        val all = mapOf("title" to name, "text" to null, "board_order" to last + 1) + values
        return store.capture(name, PROJECT, WORK, extra = all) != null
    }

    // The name of the project to open: a new one, or the one that has the name already.
    fun make(typed: String): String? {
        val name = projectOf(typed) ?: return null
        return name.takeIf { taken(it) || keep(it, emptyMap()) }
    }

    fun summary(name: String, text: String) {
        val now = text.trim().ifEmpty { null }
        if (now != rowOf(name)?.text?.ifEmpty { null }) keep(name, mapOf("text" to now))
    }

    // The new name, or null when the old one stays.
    fun rename(name: String, typed: String): String? {
        val to = projectOf(typed)?.takeIf { it != name } ?: return null
        val free = !taken(to)
        if (free) {
            val (row, cards) = rowOf(name) to cardsOf(name)
            row?.let { store.update(it, mapOf("title" to to)) }
            cards.forEach { store.update(it, mapOf("group_name" to to)) }
        } else {
            say("There is already a project $to", null)
        }
        return to.takeIf { free }
    }

    // Takes the project away and leaves its tasks on the Board, without one.
    fun remove(name: String) {
        val (row, cards) = rowOf(name) to cardsOf(name)
        row?.let { store.update(it, mapOf("deleted" to true)) }
        cards.forEach { store.update(it, mapOf("group_name" to null)) }
        say("Project deleted, its tasks are on the Board") {
            row?.let { store.update(it, mapOf("deleted" to false)) }
            cards.forEach { store.update(it, mapOf("group_name" to name)) }
        }
    }

    // Puts the project one place up or down, and writes the places that change.
    fun shift(name: String, list: List<Project>, by: Int) {
        val names = list.map { it.name }.toMutableList()
        val from = names.indexOf(name)
        if (from < 0 || from + by !in names.indices) return
        names.add(from + by, names.removeAt(from))
        names.forEachIndexed { i, n -> if (rowOf(n)?.boardOrder != i.toDouble()) keep(n, mapOf("board_order" to i)) }
    }
}

// What a chat is asked to build: the tasks that are not done, in the order of the page. The desktop app asks the same.
fun buildText(name: String, tasks: List<Row>): String {
    val left = tasks.filter { it.column != Column.Done }
        .mapIndexed { i, t -> "${i + 1}. ${t.title.orEmpty().trim().ifEmpty { "Untitled" }}" }
    return "Build the project \"$name\" from the Board. " +
        "Read its tasks, their subtasks and their sketches there first.\n\n" + left.joinToString("\n")
}
