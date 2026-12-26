package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.chat.composer.DiffView
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.ToolDetail
import no.pradhan.agentview.nativeapp.chat.transcript.editPairs
import no.pradhan.agentview.nativeapp.chat.transcript.isDenied
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.transcript.stepWords
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.WorkPage
import no.pradhan.agentview.nativeapp.net.WorkRow
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.workspace.langOf

// A step of an agent: its line on the agent's page, and the page that opens from it.
internal class StepPage(val use: ChatEvent, val result: ChatEvent?, val page: WorkPage)

// runs: the agent does, and so does a step without a result.
internal fun stepPage(events: List<ChatEvent>, step: String, cwd: String, runs: Boolean): StepPage? {
    val use = events.firstOrNull { it.kind == "tool_use" && it.id == step } ?: return null
    val result = events.lastOrNull { it.kind == "tool_result" && it.toolUseId == step }
    val state = when {
        result == null -> if (runs) "running" else "stopped"
        result.stopped || isDenied(result) -> "stopped"
        result.isError -> "failed"
        else -> "done"
    }
    val row = WorkRow(step, "command", stepWords(use, cwd, result), state, use.at, result?.at)
    val command = use.input.s("command").takeIf { use.name == "Bash" }
    return StepPage(use, result, WorkPage(row, command, result?.text.orEmpty(), result?.cut == true))
}

// The steps a line of the transcript stands for: one, or each change of a file.
internal fun usesOf(item: Item): List<ChatEvent> = when (item) {
    is Item.Step -> listOf(item.use)
    is Item.File -> item.uses
    is Item.Agent -> listOf(item.use)
    else -> emptyList()
}

@Composable
internal fun StepLines(item: Item, cwd: String, onOpen: (ChatEvent) -> Unit) = Column {
    for (use in usesOf(item)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable { onOpen(use) },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
        ) {
            OneLine(
                stepWords(use, cwd, (item as? Item.Step)?.result),
                Modifier.weight(1f, fill = false),
                style = Type.subheadline,
                color = palette.fgMuted
            )
            TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
        }
    }
}

// What a step that is no command did.
@Composable
internal fun StepBody(step: StepPage, outputs: StepOutputs) = Column(
    Modifier.verticalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    val changes = editPairs(step.use.name, step.use.input)
    if (changes == null || step.result?.isError == true) {
        ToolDetail(step.use, step.result, outputs)
    } else {
        for ((a, b) in changes) DiffView(lineDiff(a, b), langOf(step.use.input.s("file_path")))
    }
}
