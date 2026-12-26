package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildDesign
import no.pradhan.agentview.nativeapp.app.hub.jumpTo
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.app.hub.showTranscript
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.chat.design.approveDesign
import no.pradhan.agentview.nativeapp.chat.design.designAsk
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.SHOW_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.phaseStep
import no.pradhan.agentview.nativeapp.codex.autopilot.waitsForYou
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad

// Over the tasks: what the build needs from you, else why it stands still, how it ended, or the step it is on.
@Composable
internal fun BuildTop(hub: Hub, facts: BuildFacts, top: FlowTop, flow: BuildFlow?) = Column {
    val run = facts.run
    val yours = top == FlowTop.Answer || top == FlowTop.Design || (top == FlowTop.State && waitsForYou(run))
    if (yours) NeedsHead()
    when (top) {
        FlowTop.Answer -> PendingList(facts.pending, facts.mode, hub, facts.live.provider)
        FlowTop.Design -> DesignTop(hub, run)
        FlowTop.State -> StateTop(hub, run)
        FlowTop.Step -> ListRow(phaseStep(run).orEmpty(), facts.live.now?.text)
        FlowTop.Result -> ResultTop(hub, run, flow)
    }
}

@Composable
internal fun NeedsHead() = SectionHeader(FlowPart.Needs.label, color = av.needsYou)

private class CardButton(
    val label: String,
    val variant: ButtonVariant = ButtonVariant.Outlined,
    val enabled: Boolean = true,
    val onClick: () -> Unit
)

// With a label that heads it, as on a question; without one the title does.
@Composable
private fun TopAsk(title: String, label: String?, meta: String?, buttons: List<CardButton>) = AskCard(
    label ?: title,
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    muted = label != null
) {
    if (label != null) Text(title, style = Type.headline)
    if (meta != null) Text(meta, style = Type.footnote, color = av.fgMuted)
    if (buttons.isNotEmpty()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            buttons.forEach {
                Button(
                    it.label,
                    it.onClick,
                    Modifier.weight(1f),
                    variant = it.variant,
                    enabled = it.enabled,
                    fill = true
                )
            }
        }
    }
}

// Approve stands beside Show design only when there is one version it can mean.
@Composable
private fun DesignTop(hub: Hub, run: ChatRun) {
    val (design) = rememberLoad(run.id, run.why, run.design?.at) {
        if (run.why == LOOK_AT_DESIGN) hub.buildDesign(run.chatId) else null
    }
    var sending by remember(run.id, run.design?.at) { mutableStateOf(false) }
    val ask = remember(run, design.data) { designAsk(run, design.data) }
    val show = CardButton(
        SHOW_DESIGN,
        if (ask.approve == null) ButtonVariant.Filled else ButtonVariant.Outlined
    ) { hub.showDesign(run.chatId) }
    val approve = ask.approve?.let { at ->
        CardButton("Approve", ButtonVariant.Filled, enabled = !hub.readOnly && !sending) {
            sending = true
            hub.approveDesign(run.chatId, at) { sending = false }
        }
    }
    TopAsk(ask.title, ask.label, null, listOfNotNull(show, approve))
}

@Composable
private fun StateTop(hub: Hub, run: ChatRun) {
    val state = remember(run.state, run.why, run.waits) { buildState(run) } ?: return
    // Your comments are sent from the spec, so that is the way on while Build all waits for them.
    val spec = CardButton("Open spec", if (state.off) ButtonVariant.Filled else ButtonVariant.Outlined) {
        hub.openSpec(run, run.chatId)
    }
    val goOn = state.action?.let { label ->
        // A wait that ends by itself asks nothing of you, so its button is quiet.
        val variant = if (state.waits || state.off) ButtonVariant.Outlined else ButtonVariant.Filled
        CardButton(label, variant, enabled = !hub.readOnly && !state.off) { hub.runControl(run, "resume") }
    }
    TopAsk(state.title, null, state.meta, listOfNotNull(spec.takeIf { run.why == BUILD_APPROVE }, goOn))
}

@Composable
private fun ResultTop(hub: Hub, run: ChatRun, flow: BuildFlow?) {
    if (flow == null) return
    val result = remember(run.why, flow) { buildResult(run, flow.merged, flow.total) }
    TopAsk(
        result.title,
        null,
        result.meta,
        listOf(
            CardButton("Open spec") { hub.openSpec(run, run.chatId) },
            CardButton("Read the summary", ButtonVariant.Filled) { hub.readSummary(run.chatId) }
        )
    )
}

// The last reply of the chat, from its first line.
private fun Hub.readSummary(chat: String) {
    val last = store.state.value.events.lastOrNull {
        it.kind == "assistant" && it.parent == null && it.text.isNotBlank()
    }
    showTranscript(chat)
    if (last != null) jumpTo(chat, last.id)
}

// Why a build without tasks stands still, over the box: nothing else in its transcript says it.
@Composable
internal fun PausedLine(hub: Hub, run: ChatRun) {
    val state = remember(run.state, run.why, run.waits) { buildState(run) } ?: return
    val goOn = state.action?.takeIf { !state.off }
    ListRow(state.title, state.meta, trailing = goOn?.let { { ResumeButton(hub, run, it) } })
}
