package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.buildpage.Typed
import no.pradhan.agentview.nativeapp.chat.buildpage.said
import no.pradhan.agentview.nativeapp.chat.composer.unsentWait
import no.pradhan.agentview.nativeapp.chat.design.Pin
import no.pradhan.agentview.nativeapp.chat.design.Spot
import no.pradhan.agentview.nativeapp.chat.design.nearNote
import no.pradhan.agentview.nativeapp.chat.design.writtenNotes
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.PlanActs
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.net.PlanScreen
import no.pradhan.agentview.nativeapp.net.ScreenVersion

// The spot you write about now. n is the number on its pin, old its place in the notes when it is pinned already.
@Stable
internal class SpotNote(val at: ScreenVersion, val n: Int, val old: Int?, private val note: DesignNote) {
    val typed = Typed(note.text)
    val state get() = note.state
    val under get() = note.under

    fun pin() = Pin(n, note.x, note.y, typed.text, note.view)

    fun within(notes: List<DesignNote>, text: String = typed.text.trim()) =
        writtenNotes(notes, old, note.copy(text = text))

    // Whether a tap hits this new pin again.
    fun isAt(at: ScreenVersion, state: String, spot: Spot) =
        old == null && at == this.at && nearNote(listOf(note), state, spot) != null
}

// What you point at on the drawings of a plan, and what you type about its parts. The notes live on the server until
// they are sent; what was just written shows before it answers.
@Stable
internal class PlanNotes(
    private val plan: () -> BuildPlan?,
    private val tell: (act: JsonObject, done: (Boolean) -> Unit) -> Unit
) {
    var writing by mutableStateOf<SpotNote?>(null)
        private set

    private val mine = mutableStateMapOf<ScreenVersion, List<DesignNote>>()
    private val said = HashMap<String, Typed>()

    private fun screen(id: String): PlanScreen? =
        plan()?.parts?.firstNotNullOfOrNull { p -> p.screens.firstOrNull { it.id == id } }

    private fun stored(at: ScreenVersion) =
        screen(at.screen)?.notes?.firstOrNull { it.version == at.version }?.notes.orEmpty()

    private fun on(at: ScreenVersion) = mine[at] ?: stored(at)

    // The notes on a part's drawings that are not sent.
    fun unsent(part: PlanPart) = part.screens.sumOf { s -> s.at()?.let { on(it).size } ?: 0 }

    // Why Build all has to wait. A note you are writing counts too.
    fun waits(plan: BuildPlan): String? {
        val now = writing?.takeIf { it.old == null && it.typed.text.isNotBlank() }
        return unsentWait(plan.parts.sumOf(::unsent) + if (now == null) 0 else 1, "note") ?: plan.waits
    }

    fun writingOn(part: PlanPart) = writing?.takeIf { w -> part.screens.any { it.id == w.at.screen } }

    // What the box of the part holds: the note being written, else what you say about the part.
    fun typedOn(part: PlanPart): Typed = writingOn(part)?.typed ?: saidOn(part.id)

    private fun saidOn(part: String) = said.getOrPut(part) { Typed() }

    fun pins(s: PlanScreen, state: String): List<Pin> {
        val at = s.at() ?: return emptyList()
        val pinned = on(at).mapIndexedNotNull { i, n ->
            Pin(i + 1, n.x, n.y, n.text, n.view).takeIf { n.state == state }
        }
        val new = writing?.takeIf { it.at == at && it.old == null && it.state == state }
        return pinned + listOfNotNull(new?.pin())
    }

    // The note whose pin was hit, else a new one on that spot, which takes what was typed before it.
    fun tap(part: PlanPart, s: PlanScreen, state: String, spot: Spot) {
        val at = s.at()
        val now = writing
        if (at == null || now?.isAt(at, state, spot) == true) return
        keep()
        val notes = on(at)
        val hit = nearNote(notes, state, spot)
        val next = if (hit != null) {
            SpotNote(at, hit + 1, hit, notes[hit])
        } else {
            SpotNote(at, notes.size + 1, null, DesignNote(state, spot.x, spot.y, spot.under, view = spot.view))
        }
        if (now == null && hit == null) {
            next.typed.text = saidOn(part.id).text
            saidOn(part.id).text = ""
        }
        writing = next
    }

    // Pins the note being written, so you can point at the next spot. One without text goes.
    fun keep(done: (Boolean) -> Unit = {}) {
        val now = writing ?: return done(true)
        writing = null
        store(now.at, now.within(on(now.at))) { ok ->
            if (!ok && writing == null) writing = now
            done(ok)
        }
    }

    fun drop() {
        val now = writing ?: return
        writing = null
        store(now.at, now.within(on(now.at), text = ""))
    }

    private fun store(at: ScreenVersion, notes: List<DesignNote>, done: (Boolean) -> Unit = {}) {
        if (notes == on(at)) return done(true)
        mine[at] = notes
        tell(PlanActs.notes(at, notes)) { ok ->
            if (!ok && mine[at] == notes) mine.remove(at)
            done(ok)
        }
    }

    // Asks for the change: every note on the part's drawings, or what you say about the part.
    fun send(part: PlanPart, text: String, done: (Boolean) -> Unit) {
        val words = if (writingOn(part) == null) text else ""
        keep { ok -> if (ok) sendNotes(part, words, done) else done(false) }
    }

    private fun sendNotes(part: PlanPart, words: String, done: (Boolean) -> Unit) {
        val drawings = part.screens.mapNotNull { s -> s.at()?.takeIf { on(it).isNotEmpty() } }
        when {
            drawings.isNotEmpty() -> sendDrawing(drawings, words, done)
            words.isEmpty() -> done(true)
            else -> tell(PlanActs.change(words, part = part.id), done)
        }
    }

    // One message for each drawing. The words go with the first.
    private fun sendDrawing(drawings: List<ScreenVersion>, words: String, done: (Boolean) -> Unit) {
        val at = drawings.first()
        tell(PlanActs.change(words, screen = at.screen)) { ok ->
            if (ok) mine[at] = emptyList()
            done(ok)
            if (ok && drawings.size > 1) sendDrawing(drawings.drop(1), "") {}
        }
    }

    // The plan was read again. What you wrote about a drawing that is replaced stays in the part's box.
    fun settle() {
        mine.keys.filter { mine[it] == stored(it) }.forEach { mine.remove(it) }
        val gone = writing?.takeIf { screen(it.at.screen)?.version != it.at.version } ?: return
        writing = null
        val part = plan()?.parts?.firstOrNull { p -> p.screens.any { it.id == gone.at.screen } }
        val box = part?.let { saidOn(it.id) }
        if (box?.text?.isBlank() == true) box.text = gone.typed.text
    }
}

private fun PlanScreen.at() = version?.let { ScreenVersion(id, it) }
