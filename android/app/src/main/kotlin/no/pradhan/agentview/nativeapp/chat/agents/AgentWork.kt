package no.pradhan.agentview.nativeapp.chat.agents

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.Tokens
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.ItemRow
import no.pradhan.agentview.nativeapp.chat.transcript.UserRow
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.select

// report: null while it runs, or when it gave none.
class AgentWork(
    val id: String,
    val prompt: String,
    val report: String?,
    val steps: List<Item>,
    val running: Boolean
)

fun agentWork(a: Agent): AgentWork {
    val running = a.status == "running"
    return AgentWork(a.id, a.prompt, if (running) null else reportText(a), a.item.steps, running)
}

// What an agent was asked, what it reported and its steps, the newest first while it runs. earlier: the way to the
// steps that are not loaded. row: how a step or a message looks, as in the chat when it is left out.
@Composable
fun AgentBody(
    hub: Hub,
    a: AgentWork,
    chat: String,
    onOpenAgent: (String) -> Unit,
    earlier: @Composable () -> Unit = {},
    row: (@Composable (Item) -> Unit)? = null
) {
    val cwd by hub.store.state.select { it.session?.cwd.orEmpty() }
    val older: LazyListScope.() -> Unit = { item { earlier() } }
    val pad = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        if (a.prompt.isNotBlank()) {
            item { Box(pad) { UserRow(hub, Item.User("prompt:${a.id}", a.prompt, 0, false), chat, readOnly = true) } }
        }
        if (!a.report.isNullOrBlank()) item { Markdown(a.report, pad) }
        if (!a.running) older()
        items(if (a.running) a.steps.asReversed() else a.steps, key = { it.id }) { s ->
            Box(Modifier.padding(horizontal = Tokens.listPad)) {
                row?.invoke(s) ?: ItemRow(hub, s, chat, cwd, !a.running, onOpenAgent, readOnly = true)
            }
        }
        if (a.running) older()
        if (a.running && a.steps.isEmpty()) item { HintLine("No steps yet") }
    }
}
