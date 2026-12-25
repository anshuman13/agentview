package no.pradhan.agentview.nativeapp.chat.composer

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.attach

// The box of the new chat page.
internal const val NEW_BOX = "new"

// The box under a chat that is starting.
internal const val NEXT_BOX = "next"

// The files on their way into the message of a chat, kept with the Hub: leaving the chat neither stops an upload nor
// frees Send. One that is there is a mark in the chat's draft.
internal class BoxFiles(private val hub: Hub) {
    class Held(val box: String, val picked: Picked, val row: OnItsWay)

    val held = MutableStateFlow(emptyList<Held>())

    // The box on screen, which has its marks and words itself.
    val open = mutableMapOf<String, ComposerState>()
    private var next = 0

    // One file at a time in the order they were picked, which a Mutex keeps.
    private val turn = Mutex()

    fun rows(box: String, marks: List<String> = marks(box), all: List<Held> = held.value) =
        fileRows(marks, all.filter { it.box == box }.map { it.row })

    fun add(box: String, p: Picked) {
        val row = OnItsWay(next++, marks(box).size, p.name, p.mime.startsWith("image/"), stateOf(p.size))
        held.update { it + Held(box, p, row) }
        if (row.state == FileState.Uploading) upload(row.id)
    }

    fun retry(id: Int) {
        if (find(id)?.row?.state != FileState.Failed) return
        change(id) { it.copy(state = FileState.Uploading) }
        upload(id)
    }

    fun remove(box: String, f: FileRow) {
        if (f.id != null) held.update { all -> all.filter { it.row.id != f.id } }
        if (f.mark == null) return
        shift(box, { it.before > f.mark }, -1)
        setMarks(box, marks(box).filterIndexed { i, _ -> i != f.mark })
    }

    fun removeAll(box: String) {
        held.update { all -> all.filter { it.box != box } }
        setMarks(box, emptyList())
    }

    // Files still on their way go into another box, behind the ones it has.
    fun move(from: String, to: String) {
        val there = marks(to).size
        held.update { all ->
            all.map { if (it.box == from) Held(to, it.picked, it.row.copy(before = it.row.before + there)) else it }
        }
    }

    // The message is on its way, without the files that were too large.
    fun sent(box: String) = held.update { all ->
        all.filter { it.box != box || it.row.state != FileState.Large }
    }

    private fun find(id: Int) = held.value.firstOrNull { it.row.id == id }

    private fun change(id: Int, to: (OnItsWay) -> OnItsWay) = held.update { all ->
        all.map { if (it.row.id == id) Held(it.box, it.picked, to(it.row)) else it }
    }

    private fun shift(box: String, which: (OnItsWay) -> Boolean, by: Int) = held.update { all ->
        all.map {
            val moves = it.box == box && which(it.row)
            if (moves) Held(box, it.picked, it.row.copy(before = it.row.before + by)) else it
        }
    }

    private fun upload(id: Int) = hub.viewModelScope.launch {
        turn.withLock {
            // Removed while it waited.
            val p = find(id)?.picked ?: return@withLock
            val got = withContext(Dispatchers.IO) { runCatching(p.read) }
            val bytes = got.getOrNull()
            val path = bytes?.let { hub.attach(p.name, p.mime, it) }
            val large = got.exceptionOrNull() is FileTooBig
            when {
                path != null -> arrived(id, attachMark(p.mime, path))
                large -> change(id) { it.copy(state = FileState.Large) }
                else -> {
                    if (bytes == null) hub.notify("Could not read the file")
                    change(id) { it.copy(state = FileState.Failed) }
                }
            }
        }
    }

    private fun arrived(id: Int, mark: String) {
        val at = held.value.indexOfFirst { it.row.id == id }
        if (at < 0) return
        val h = held.value[at]
        val later = held.value.drop(at + 1).map { it.row.id }
        held.update { all -> all.filter { it !== h } }
        shift(h.box, { it.id in later }, 1)
        val marks = marks(h.box)
        val place = h.row.before.coerceAtMost(marks.size)
        setMarks(h.box, marks.take(place) + mark + marks.drop(place))
    }

    private fun marks(box: String) = when (box) {
        NEW_BOX -> hub.fresh.state.value.marks
        NEXT_BOX -> hub.fresh.added.value
        else -> open[box]?.marks ?: splitMarks(hub.draft(box)).marks
    }

    private fun setMarks(box: String, marks: List<String>) {
        val on = open[box]
        when {
            box == NEW_BOX -> hub.fresh.files(marks)
            box == NEXT_BOX -> hub.fresh.added.value = marks
            on != null -> on.replaceMarks(marks)
            else -> hub.setDraft(box, joinMarks(splitMarks(hub.draft(box)).body, marks))
        }
    }
}
