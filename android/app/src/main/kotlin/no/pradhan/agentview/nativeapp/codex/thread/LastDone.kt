package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.overview.sentence
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.codex.overview.taskKey
import no.pradhan.agentview.nativeapp.codex.same.missedLine
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

// What a card's button did, or why it did not. about is the request that was not answered, whose own card says so too.
internal data class DoneLine(
    val text: String,
    val at: Long,
    val undo: (() -> Unit)? = null,
    val wrong: Boolean = false,
    val about: String? = null,
    val undoable: () -> Boolean = { true }
)

// What you did last in the thread. It is said over the next card, as a message at the foot would cover that card's
// buttons. Elsewhere the message at the foot says it.
internal class LastDone(private val now: () -> Long = System::currentTimeMillis) {
    // The thread is on screen.
    var open = false

    var line by mutableStateOf<DoneLine?>(null)
        private set

    fun say(text: String, undo: (() -> Unit)? = null, undoable: () -> Boolean = { true }) {
        line = DoneLine(text, now(), undo, undoable = undoable)
    }

    // False when the thread is not there to say it.
    fun wrong(why: String, row: HubRow? = null): Boolean {
        val text = if (row == null) why else "${shortPerson(row)}: $why"
        if (open) line = DoneLine(text, now(), wrong = true, about = row?.key)
        return open
    }

    // One line for all of them, as each new line takes the place of the one before it.
    fun missed(rows: List<HubRow>): Boolean {
        val text = missedLine(rows.map(::shortPerson))
        if (open) line = DoneLine(text, now(), wrong = true, about = rows.singleOrNull()?.key)
        return open
    }

    // What went wrong before is being sent again.
    fun forgetWrong() {
        if (line?.wrong == true) line = null
    }

    fun takeBack() {
        val undo = line?.undo
        line = null
        undo?.invoke()
    }
}

// It keeps its place that day, until something newer is said.
internal fun doneShown(line: DoneLine?, last: Message?, card: Card?, now: Long): DoneLine? = line?.takeIf {
    sameDay(it.at, now) && (last == null || last.at <= it.at) && (it.about == null || taskKey(it.about) != card?.key)
}

@Composable
internal fun DoneView(line: DoneLine, onUndo: () -> Unit) =
    UndoLine(line.text, onUndo.takeIf { line.undo != null && line.undoable() }, line.wrong)

@Composable
internal fun UndoLine(text: String, onUndo: (() -> Unit)?, wrong: Boolean = false) = Row(
    Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(sentence(text), Modifier.weight(1f), style = Type.body, color = if (wrong) av.err else av.fgMuted)
    if (onUndo != null) Button("Undo", onUndo, size = ButtonSize.Sm)
}
