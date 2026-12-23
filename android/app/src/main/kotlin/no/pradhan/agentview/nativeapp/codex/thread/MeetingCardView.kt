package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.togglePick
import no.pradhan.agentview.nativeapp.ui.Checkbox
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural

// The actions of a meeting that is over. Choose turns those that are no task yet into boxes to tick.
@Composable
internal fun AfterView(card: Card.After, now: Long, readOnly: Boolean, does: CardDoes) {
    var picked by rememberSaveable { mutableStateOf<Set<String>?>(null) }
    val chosen = picked
    val tap = if (chosen == null) Modifier.clickable { does.openCard(card) } else Modifier
    Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).then(tap)) {
        val words = cardWords(card, now, readOnly, LocalMeetingTitles.current)
        CardHead(words.title, words.line)
        if (chosen == null) {
            card.actions.forEach { Step(actionStep(it, now)) }
        } else {
            card.toAdd.forEach { r ->
                val step = actionStep(r, now)
                Checkbox(r.key in chosen, { picked = togglePick(chosen, r.key) }, step.text, hint = step.line)
            }
        }
        key(chosen == null) {
            CardButtons(afterButtons(card.toAdd.size, chosen), null) {
                when (it) {
                    Press.Choose -> picked = emptySet()
                    Press.Cancel -> picked = null
                    else -> does.press(it, card, picked = chosen)
                }
            }
        }
    }
}

@Composable
internal fun AddedView(added: Added, st: CodexState, profile: String?, does: CardDoes) {
    val meeting = st.meetings.firstOrNull { it.key == added.meeting && matchesProfile(profile, it) } ?: return
    val open = undoable(added, st.items)
    Panel {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Added ${plural(added.tasks.size, "task")}", style = Type.headline, color = av.fg)
                Text(meetingTitle(meeting), style = Type.meta, color = av.fgMuted)
            }
            if (open.isNotEmpty()) TextAction("Undo") { does.undoAdded(added, open) }
        }
    }
}
