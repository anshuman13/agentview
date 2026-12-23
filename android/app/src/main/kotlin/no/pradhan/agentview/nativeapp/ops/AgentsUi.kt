package no.pradhan.agentview.nativeapp.ops

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.stopTask
import no.pradhan.agentview.nativeapp.chat.transcript.ItemRow
import no.pradhan.agentview.nativeapp.chat.work.ANOTHER_CHAT
import no.pradhan.agentview.nativeapp.chat.work.Over
import no.pradhan.agentview.nativeapp.chat.work.OverLine
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLabel
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// One agent's report, prompt and steps, and the list of the chat's sub-agents shown
// in the Chat sheet. Not a tab.
@Composable
fun AgentScreen(
    hub: Hub,
    id: String,
    onBack: () -> Unit,
    onOpenAgent: (String) -> Unit,
    onStep: (String) -> Unit
) {
    val view by hub.transcript.view.collectAsStateWithLifecycle()
    val cwd by hub.store.state.select { it.session?.cwd ?: "" }
    val shownId by hub.store.state.select { it.shownId }
    val title by hub.store.state.select(shownId) { st -> st.live.firstOrNull { it.id == shownId }?.title.orEmpty() }
    val agent = remember(view, id) { view.agents.firstOrNull { it.id == id } }
    if (agent != null) {
        val at = view.agents.indexOf(agent)
        val over = Over(
            shownId,
            title.ifBlank { ANOTHER_CHAT },
            at + 1,
            view.agents.size,
            view.agents.getOrNull(at - 1)?.id,
            view.agents.getOrNull(at + 1)?.id
        )
        AgentPage(hub, agent, cwd, over, onBack, onOpenAgent, onStep)
        return
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Agent", onBack)
        EmptyState("Agent not found", "It is not in the chat on screen", icon = "hubot", small = false)
    }
}

@Composable
fun AgentList(agents: List<Agent>, now: () -> Long, onOpen: (String) -> Unit) {
    for ((name, rows) in agentGroups(agents)) {
        if (name != null) SectionHeader(name, rows.size.toString())
        Group {
            rows.forEachIndexed { i, a ->
                if (i > 0) Hairline(lead = true)
                ListRow(a.description, agentRowMeta(a), leading = {
                    StatusDot(agentDot(a.status))
                }, trailing = { RowLabel(agentTrailing(a, now())) }, onClick = { onOpen(a.id) })
            }
        }
    }
}

@Composable
private fun AgentPage(
    hub: Hub,
    a: Agent,
    cwd: String,
    over: Over,
    onBack: () -> Unit,
    onOpenAgent: (String) -> Unit,
    onStep: (String) -> Unit
) {
    BackHandler(onBack = onBack)
    val running = a.status == "running"
    val canStop by hub.store.state.select { it.session?.capabilities?.stopTask ?: true }
    val now by rememberNow(running)
    Column(Modifier.fillMaxSize()) {
        OverLine(over, "agent", onBack, onOpen = onStep)
        PageHeader(a.description, subtitle = { SlotText(agentMeta(a, now)) }) {
            if (running && canStop && a.group == null) {
                Button("Stop", {
                    hub.stopTask(a.id)
                }, Modifier.padding(end = Tokens.sp6), size = ButtonSize.Sm, icon = "debug-stop")
            }
        }
        AgentBody(hub, a, cwd, over.parent, onOpenAgent)
    }
}

@Composable
fun AgentBody(hub: Hub, a: Agent, cwd: String, chat: String, onOpenAgent: (String) -> Unit) {
    val running = a.status == "running"
    val now by rememberNow(running)
    var prompt by rememberSaveable(a.id) { mutableStateOf(false) }
    val copyText = rememberCopyText()
    val pad = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)
    LazyColumn(Modifier.fillMaxSize()) {
        if (running) {
            a.info?.progress?.let { item { Text(it, pad, style = Type.subheadline, color = av.fg) } }
            item {
                Text(
                    "Last activity ${elapsed(now - a.lastAt)} ago" +
                        if (a.lastStep.isNotEmpty()) " · ${a.lastStep}" else "",
                    pad,
                    style = Type.footnote,
                    color = av.fgMuted
                )
            }
            item {
                Text(
                    "The report shows here when the agent finishes.",
                    pad,
                    style = Type.footnote,
                    color = av.fgMuted
                )
            }
        } else {
            item { Markdown(reportText(a), pad) }
            item {
                Box(pad) {
                    Button("Copy report", {
                        copyText(reportText(a), "Report")
                    }, size = ButtonSize.Sm, icon = "copy")
                }
            }
        }
        if (!running) promptItems(a.prompt, prompt, pad) { prompt = !prompt }
        item { SectionHeader("Steps", a.item.steps.size.toString()) }
        if (a.item.steps.isEmpty()) item { Box(pad) { EmptyState("No steps yet") } }
        items(if (running) a.item.steps.asReversed() else a.item.steps, key = {
            it.id
        }) { s ->
            Box(
                Modifier.padding(horizontal = Tokens.listPad)
            ) { ItemRow(hub, s, chat, cwd, !running, onOpenAgent) }
        }
        if (running) promptItems(a.prompt, prompt, pad) { prompt = !prompt }
        item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}

private fun LazyListScope.promptItems(text: String, open: Boolean, pad: Modifier, onToggle: () -> Unit) {
    if (text.isEmpty()) return
    item { SectionHeader("Prompt", open = open, onToggle = onToggle) }
    if (open) item { Markdown(text, pad) }
}
