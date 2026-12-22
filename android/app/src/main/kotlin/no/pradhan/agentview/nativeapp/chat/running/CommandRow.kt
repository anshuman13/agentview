package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.shellRows
import no.pradhan.agentview.nativeapp.chat.transcript.shellText
import no.pradhan.agentview.nativeapp.chat.transcript.shellTokens
import no.pradhan.agentview.nativeapp.net.BackgroundShell
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.RowLabel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.keepScrollInside

// A command left running in the background, with its newest output line; a tap opens the command and its output.
@Composable
internal fun CommandRow(hub: Hub, shell: BackgroundShell, now: () -> Long) {
    var open by remember(shell.toolUseId) { mutableStateOf(false) }
    val row = shellRows(listOf(shell), now()).running.singleOrNull() ?: return
    ListRow(
        row.label,
        if (open) null else lastOutput(shell),
        leading = { AvIcon("terminal", null, Tokens.icon) },
        trailing = {
            RowLabel(row.time)
            StopButton(hub, row.toolUseId, row.label)
        },
        onClick = { open = !open }
    )
    if (open) CommandOutput(shell.command.orEmpty(), row.detail)
}

@Composable
private fun CommandOutput(command: String, detail: String) {
    // The open output follows its end as the command writes more.
    val scroll = rememberScrollState()
    LaunchedEffect(detail, scroll.maxValue) { scroll.scrollTo(scroll.maxValue) }
    val head = "$ $command"
    val text = if (command.isNotEmpty() && detail.startsWith(head)) {
        val colored = shellText(remember(command) { shellTokens(command) })
        buildAnnotatedString {
            withStyle(SpanStyle(color = av.synOperator)) { append("$ ") }
            append(colored)
            append(detail.substring(head.length))
        }
    } else {
        AnnotatedString(detail)
    }
    Text(
        text,
        Modifier.fillMaxWidth().heightIn(max = Tokens.touch * OUTPUT_ROWS).background(av.containerLowest)
            .keepScrollInside().verticalScroll(scroll).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        style = Type.footnote.copy(fontFamily = FontFamily.Monospace),
        color = av.fg,
    )
}

private const val OUTPUT_ROWS = 5
