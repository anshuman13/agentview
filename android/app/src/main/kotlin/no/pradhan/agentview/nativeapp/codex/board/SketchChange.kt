package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.Drafts

// What the field holds once the words of a failed version are back in it. Cases in shared/fixtures/sketch-kept.json;
// the desktop has the same rules in hub/board/refine.rs.
fun keptText(failed: String, typed: String): String = when {
    typed.isBlank() -> failed
    typed.startsWith(failed) -> typed
    else -> "$failed\n$typed"
}

// What goes to the server. again: it is what failed, which the server still has.
class Asked(val version: Int?, val text: String, val notes: List<DesignNote>, val again: Boolean)

// What should change in one sketch of a task: the words under it and the notes pinned on its versions, until they are
// sent.
@Stable
class SketchChange(private val drafts: Drafts, private val draft: String) {
    var text by mutableStateOf(drafts.get(draft))
        private set
    private var pinned by mutableStateOf(emptyMap<Int, List<DesignNote>>())

    // The failed version whose words and notes were put back.
    private var failed: SketchDrawing? = null

    // An answer is on its way, and why the last one was a no.
    var busy by mutableStateOf(false)
        private set
    var refused by mutableStateOf<String?>(null)
        private set

    fun type(to: String) {
        text = to
        drafts.set(draft, to)
    }

    fun notes(version: Int?): List<DesignNote> = version?.let { pinned[it] }.orEmpty()

    fun pin(version: Int, notes: List<DesignNote>) {
        pinned = if (notes.isEmpty()) pinned - version else pinned + (version to notes)
    }

    // Puts what a failed version was asked back in the field and on the sketch, and takes it out once that is over.
    // version is the one on show.
    fun follow(now: SketchDrawing?, version: Int?) {
        val was = failed
        if (now == was) return
        failed = now
        var typed = if (was != null && text.trim() == was.text) "" else text
        var notes = notes(version) - was?.notes.orEmpty().toSet()
        if (now != null) {
            typed = keptText(now.text, typed)
            notes = now.notes + (notes - now.notes.toSet())
        }
        if (typed != text) type(typed)
        if (version != null) pin(version, notes)
    }

    // The field and the notes on this version, null when there is nothing to send. As they came back from a failed
    // version, or without any, that one is tried again.
    fun ask(version: Int?): Asked? {
        val typed = text.trim()
        val notes = notes(version)
        val none = typed.isEmpty() && notes.isEmpty()
        val again = failed?.let { none || (it.text == typed && it.notes == notes) } == true
        if (busy || (none && !again)) return null
        begin()
        return Asked(version, typed, notes, again)
    }

    fun begin() {
        busy = true
        refused = null
    }

    fun refuse(why: String) {
        busy = false
        refused = why
    }

    fun done() {
        busy = false
    }

    // The server has it. What was typed or pinned since stays.
    fun took(asked: Asked) {
        busy = false
        failed = null
        if (text.trim() == asked.text) type("")
        if (asked.version != null) pin(asked.version, notes(asked.version) - asked.notes.toSet())
    }
}

// The changes of every sketch by task. They stay when a task closes, the words also when the app does.
class SketchChanges(private val drafts: Drafts) {
    private val all = mutableMapOf<Pair<String, SketchKey>, SketchChange>()

    fun of(card: String, key: SketchKey) = all.getOrPut(card to key) {
        SketchChange(drafts, "card:$card:sketch:${key.slug}/${key.screen}")
    }
}

// Draw one: the line of text for a sketch that is not there yet.
@Stable
class FirstSketch {
    var open by mutableStateOf(false)
    var text by mutableStateOf("")
    var busy by mutableStateOf(false)
    var refused by mutableStateOf<String?>(null)

    fun show() {
        refused = null
        open = true
    }
}
