package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deny
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.ui.plural

// Null when the change can't be read.
private fun parts(p: Pending.Permission): List<ReadPart>? =
    if (!changeReads(p.toolName, p.input)) {
        null
    } else {
        editFiles(p.toolName, p.input).map { ReadPart(it.title, it.path, lineDiff(it.old, it.new)) }
    }

// The open chat's name, as its header has it.
internal fun chatName(hub: Hub): String = hub.store.state.value.let { s -> s.live.firstOrNull { it.id == s.shownId } }
    ?.title.orEmpty()

internal fun pageName(paths: List<String>): String = paths.distinct().let {
    when (it.size) {
        0 -> "Change"
        1 -> it[0].substringAfterLast('/')
        else -> plural(it.size, "file")
    }
}

// The body and buttons of a request for a long change: its files, and the way to its page.
@Composable
internal fun ChangeAsk(p: Pending.Permission, hub: Hub) {
    val card = LocalCardChat.current
    var reading by remember(p.id) { mutableStateOf(false) }
    val open = card?.open ?: { reading = true }
    val files = remember(p.input) { editFiles(p.toolName, p.input).filter { it.path.isNotEmpty() } }
    val counts by produceState(emptyMap<String, Int>(), p.input) {
        value = withContext(Dispatchers.Default) {
            parts(p).orEmpty().groupBy({ it.title }, { it.lines.size }).mapValues { it.value.sum() }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        files.map { it.title }.distinct().forEach { FileRow(it, counts[it], open) }
        Primary(if (card == null) "Read the change" else "Open", open)
        Secondary("Deny") { hub.deny(p.id, card?.id) }
    }
    if (reading) {
        val close = { reading = false }
        ChangePage(
            name = pageName(files.map { it.path }),
            chat = chatName(hub),
            of = p.input,
            read = { parts(p) },
            onBack = close,
            onRetry = { hub.open(hub.store.wanted) },
            yes = "Allow",
            onYes = {
                close()
                hub.permission(p.id, true, read = p.readFirst)
            },
            no = "Deny",
            onNo = {
                close()
                hub.deny(p.id)
            }
        )
    }
}

@Composable
private fun FileRow(name: String, lines: Int?, onClick: () -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clip(shape).border(Tokens.hairline, av.border, shape)
            .clickable(onClick = onClick).padding(horizontal = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        AvIcon("file", null, Tokens.iconSm, tint = av.fgMuted)
        Text(
            name,
            Modifier.weight(1f),
            style = Type.subheadline,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (lines != null) Text(plural(lines, "line"), style = Type.subheadline, color = av.fgMuted)
    }
}
