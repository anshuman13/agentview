package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.MEMORY_ROUTE
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.pageProposals
import no.pradhan.agentview.nativeapp.codex.wiki.replacedClaim
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.select

// What you did with the memory on the card.
private class Answered(val fact: Row, val head: String, val kept: Boolean, val undo: () -> Unit)

// The memories of the shown chat's newest turn, and what you did with them. A new turn begins with a new one.
internal class LearnedTurn(private val hub: Hub, private val chat: String, private val turn: Long?) {
    private var answered by mutableStateOf<Answered?>(null)

    // The one that Undo brought back.
    private var first by mutableStateOf<String?>(null)

    // One that asks goes before one that is saved, and the newest saved one before the others.
    private fun next(facts: List<Row>): Learned? {
        val all = chatLearned(facts, chat, turn)
        return all.firstOrNull { it.fact.key == first } ?: all.firstOrNull { !it.saved } ?: all.lastOrNull()
    }

    fun card(facts: List<Row>): MemoryCard? {
        val done = answered
        val on = next(facts)
        val fact = done?.fact ?: on?.fact ?: return null
        val asks = done == null && on?.saved == false
        return MemoryCard(
            fact,
            done?.head ?: on?.head.orEmpty(),
            fact.str("text").takeIf { done == null || done.kept },
            replacedClaim(fact, facts)?.str("text").takeIf { asks },
            asks,
            moreWait(pageProposals(facts, null).count { it.key != fact.key })
        )
    }

    // Approves or keeps out the one that asks, or takes back the one that is saved.
    fun answer(card: MemoryCard, yes: Boolean) {
        val head = when {
            !yes -> "Not remembered."
            card.old == null -> KEPT
            else -> KEPT_OVER
        }
        val ops = MemoryOps(hub.codex, { _, undo -> answered = Answered(card.fact, head, yes) { undo?.invoke() } })
        when {
            !card.asks -> ops.undoSaved(card.fact)
            yes -> ops.approve(card.fact)
            else -> ops.reject(card.fact)
        }
    }

    // Undo of the answer, or of one that was saved at once.
    fun undo(card: MemoryCard) {
        val done = answered ?: return answer(card, false)
        answered = null
        first = done.fact.key
        done.undo()
    }
}

// What the card shows. old: the words it takes the place of, while it asks. more: how many others wait in Memory.
internal data class MemoryCard(
    val fact: Row,
    val head: String,
    val text: String?,
    val old: String?,
    val asks: Boolean,
    val more: String?
)

// The hub is asked once when the chat comes on screen and when a turn ends, not on a clock, since only the Mordin tab
// syncs by itself.
@Composable
internal fun rememberLearned(hub: Hub, chat: String, events: List<ChatEvent>, busy: Boolean): LearnedTurn {
    val turn = remember(events, busy) { if (busy) null else turnStartAt(events) }
    WhileStarted(chat, turn) { if (turn != null) hub.codex.sync() }
    return remember(hub, chat, turn) { LearnedTurn(hub, chat, turn) }
}

// Under the newest finished turn: one memory with Approve, Reject and Open while it asks, or with Undo.
@Composable
internal fun LearnedLines(hub: Hub, learned: LearnedTurn) {
    val facts by hub.codex.state.select { it.facts }
    val card = learned.card(facts) ?: return
    Column(Modifier.padding(top = Tokens.sp10)) {
        Divider(Modifier.padding(bottom = Tokens.sp8))
        Text(card.head, style = Type.body, color = palette.fgMuted)
        card.text?.let {
            Text(
                it,
                Modifier.padding(top = Tokens.gapXs),
                style = Type.body.copy(fontWeight = FontWeight.Medium),
                color = palette.fgStrong
            )
        }
        card.old?.let { About("In place of", it, Modifier.padding(top = Tokens.sp6)) }
        // The next one comes up where the last one was answered.
        Rest(card.fact.key to card.asks) { CardButtons(hub, learned, card) }
    }
}

@Composable
private fun CardButtons(hub: Hub, learned: LearnedTurn, card: MemoryCard) = FlowRow(
    Modifier.padding(top = Tokens.sp6),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    val open = { route: String -> hub.link.value = DeepLink(codexRoute = route) }
    if (card.asks) {
        if (!hub.readOnly) {
            Button("Approve", { learned.answer(card, true) }, variant = ButtonVariant.Raised)
            Button("Reject", { learned.answer(card, false) }, variant = ButtonVariant.Raised)
        }
        Button("Open", { open(claimRoute(card.fact)) }, variant = ButtonVariant.Plain)
    } else {
        if (!hub.readOnly) Button("Undo", { learned.undo(card) }, variant = ButtonVariant.Raised)
        card.more?.let { Button(it, { open(MEMORY_ROUTE) }, variant = ButtonVariant.Plain) }
    }
}
