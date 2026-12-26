package no.pradhan.agentview.nativeapp.chat.changes

import no.pradhan.agentview.nativeapp.net.ReviewFile
import no.pradhan.agentview.nativeapp.net.ReviewHunk
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.plural

// The changes of a turn as a list you step through. The Mac has the same rules in chat/changes/rules.rs
// (`shared/fixtures/change-steps.json`).

// A run of changed lines, or a whole file that has none. `k` is its place in the file.
data class Change(val file: ReviewFile, val hunk: ReviewHunk?, val k: Int) {
    val state get() = if (hunk != null) hunk.state else file.state

    val name
        get() = (if (hunk != null) hunk.name else file.name) ?: when {
            hunk != null -> "Line ${hunk.line}"
            file.created -> "New file"
            file.large -> "Large change"
            else -> "Binary file"
        }

    // Null when there is nothing to show.
    val lines: List<DiffLine>?
        get() = if (hunk == null) {
            file.lines?.map { DiffLine('+', it) }
        } else {
            hunk.before.map { DiffLine(' ', it) } + hunk.del.map { DiffLine('-', it) } +
                hunk.add.map { DiffLine('+', it) } + hunk.after.map { DiffLine(' ', it) }
        }
}

fun changesOf(files: List<ReviewFile>): List<Change> = files.flatMap { f ->
    f.hunks.mapIndexed { k, h -> Change(f, h, k) }.ifEmpty { listOf(Change(f, null, 0)) }
}

// The one to decide next: the first after `at` that is open, else the first of all.
fun nextChange(all: List<Change>, at: Int? = null): Int? {
    val open = all.indices.filter { all[it].state == null && it != at }
    return open.firstOrNull { at == null || it > at } ?: open.firstOrNull()
}

fun changedLine(files: Int) = "It changed ${plural(files, "file")}"

fun undoAllTitle(count: Int) = if (count == 1) "Undo the change?" else "Undo all $count changes?"
