package no.pradhan.agentview.nativeapp.travel

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.codex.Held
import no.pradhan.agentview.nativeapp.codex.HeldStep
import no.pradhan.agentview.nativeapp.codex.TwoTexts
import no.pradhan.agentview.nativeapp.codex.Unsaved
import no.pradhan.agentview.nativeapp.ui.lineDiff

// Every line of both notes, those they share once.
fun bothNotes(mine: String, other: String): String =
    lineDiff(other.trim(), mine.trim()).joinToString("\n") { it.text }

// A trip's note while it is open for typing. A note that arrives never replaces what is typed: when both changed,
// both wait for a choice, kept over a restart. `onChoice` runs after one, to save it.
class TripNote(
    private val unsaved: Unsaved,
    trip: String,
    notes: String,
    typedOver: Pair<String, String>? = null,
    private val onChoice: (TripNote) -> Unit = {}
) : TwoTexts {
    private val key = "trips:$trip:notes"
    override var other by mutableStateOf(notes)
        private set
    private var held by mutableStateOf(
        typedOver?.let { (typed, base) -> Held(typed, listOf(base)) } ?: unsaved.open(key, notes)
    )
    private var passed by mutableStateOf<Pair<String, Boolean>?>(null)

    override val typed get() = held.typed
    override val clash get() = held.step(other) == HeldStep.Clash
    override val keptMine get() = passed?.second

    // The note that was typed over.
    val base get() = held.own.last()
    val waits get() = held.step(other) == HeldStep.Write

    // Trips are kept on the Mac.
    override fun otherFrom(at: Long) = "On the Mac"

    fun type(text: String) { held = held.copy(typed = text) }

    fun follow(notes: String) {
        other = notes
        if (held.step(notes) == HeldStep.Follow) passed = null
        held = held.seen(notes, synced = true)
        unsaved.keep(key, held, notes)
    }

    // Sends the typed text and what it was typed over, and takes in the note the server has after that. False when
    // that is another one.
    suspend fun save(send: suspend (text: String, was: String) -> String): Boolean {
        val sent = typed.trim()
        val now = send(sent, base)
        if (now == sent) held = held.copy(own = listOf(now))
        follow(now)
        return now == sent
    }

    override fun settle(mine: Boolean) {
        passed = (if (mine) other else typed) to mine
        choose(if (mine) typed else other)
    }

    override val keepBoth = {
        passed = null
        choose(bothNotes(typed, other))
    }

    override fun undo() {
        val (text, mine) = passed ?: return
        passed = typed to !mine
        choose(text)
    }

    private fun choose(text: String) {
        held = Held(text, listOf(other))
        unsaved.keep(key, held, other)
        onChoice(this)
    }
}
