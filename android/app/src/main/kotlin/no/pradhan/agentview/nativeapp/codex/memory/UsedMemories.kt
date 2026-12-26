package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.select

private fun answerOf(hub: Hub, id: String): ChatEvent? = hub.transcript.view.value.events.lastOrNull { it.id == id }

// What an answer remembered, in its menu: whether the chat knew any memory when it wrote it, and whether they show.
internal class UsedMenu(val answer: String, val knew: Boolean) {
    var open by mutableStateOf(false)
}

@Composable
internal fun rememberUsed(hub: Hub, answer: String): UsedMenu {
    val told by hub.store.state.select { it.session?.told.orEmpty() }
    return remember(told, answer) {
        val event = if (told.isEmpty()) null else answerOf(hub, answer)
        UsedMenu(answer, event != null && toldAt(told, event.at).isNotEmpty())
    }
}

@Composable
internal fun UsedItem(used: UsedMenu, close: () -> Unit) {
    if (!used.knew) return
    MenuItem("What it remembered", "lightbulb", {
        close()
        used.open = true
    })
}

// The memories the answer used. A tap on one opens its page in Memory.
@Composable
internal fun UsedMemories(hub: Hub, used: UsedMenu) {
    if (!used.open) return
    val answer = used.answer
    val close = { used.open = false }
    val facts by hub.codex.state.select { it.facts }
    val told by hub.store.state.select { it.session?.told.orEmpty() }
    val rows = remember(facts, told, answer) {
        val event = answerOf(hub, answer) ?: return@remember emptyList()
        val before = hub.transcript.view.value.events.takeWhile { it.id != answer }
        val asked = before.lastOrNull { it.kind == "user" }?.text.orEmpty()
        remembered(told, facts, event.at, "$asked ${event.text}")
    }
    Sheet(close, "This answer used", padded = false, full = false) {
        if (rows.isEmpty()) {
            // They were deleted since.
            Column(Modifier.padding(horizontal = Tokens.listPad)) { Muted("These memories are gone.") }
        }
        rows.forEach { f ->
            ItemRow(f.str("text").orEmpty(), {
                close()
                hub.link.value = DeepLink(codexRoute = claimRoute(f))
            }, RowLead.None, wraps = true, lined = true)
        }
    }
}
