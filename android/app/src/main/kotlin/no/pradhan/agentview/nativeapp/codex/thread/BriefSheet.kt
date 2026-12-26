package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.overview.BriefLine
import no.pradhan.agentview.nativeapp.codex.setup.button
import no.pradhan.agentview.nativeapp.codex.setup.fixLabel
import no.pradhan.agentview.nativeapp.codex.setup.rememberFix
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.StateRing

// Today's morning brief over the thread: at most three things, each with why it matters today.
@Composable
internal fun BriefSheet(hub: Hub, st: CodexState, profile: String?, now: Long, log: CardLog, links: BriefLinks) {
    val scope = rememberCoroutineScope()
    val rows = rowsNow(hub, st)
    // A notification can come before the brief itself.
    var loading by remember { mutableStateOf(true) }
    val waits = remember(rows, profile, now / MINUTE_MS, log.away, log.said) {
        cardsNow(rows, profile, now, log.said, log.away)
    }
    val view = briefView(rows, waits, profile, now, loading)
    val sync = suspend {
        loading = true
        hub.codex.sync()
        loading = false
    }
    LaunchedEffect(Unit) { if (view == BriefView.Loading) sync() else loading = false }
    Sheet(links.close, "Good morning", padded = false, foot = { Foot(view, links) }) {
        when (view) {
            BriefView.Loading -> Loading("Loading the brief…")
            BriefView.Failed -> EmptyState("Could not load the brief", hint = "The thread behind it still works") {
                Button("Try again", { scope.launch { sync() } }, variant = ButtonVariant.Filled)
            }
            is BriefView.Quiet ->
                Text(view.line, Modifier.padding(horizontal = Tokens.listPad), style = Type.body, color = palette.fg)
            is BriefView.Things -> {
                brokenNow(hub, st).firstOrNull()?.let { NotRead(hub, it, now, links.close) }
                Things(view.lines) { line -> links.start(cardOf(line, waits)) }
            }
        }
    }
}

@Composable
private fun Foot(view: BriefView, links: BriefLinks) {
    val wide = Modifier.fillMaxWidth().padding(Tokens.listPad)
    when (view) {
        is BriefView.Things -> Button("Start", { links.start(null) }, wide, variant = ButtonVariant.Filled)
        is BriefView.Quiet -> Button(Press.Today.label, links.today, wide, variant = ButtonVariant.Raised)
        else -> Unit
    }
}

@Composable
private fun Things(lines: List<BriefLine>, onStart: (BriefLine) -> Unit) = lines.forEach { line ->
    Thing(line) { onStart(line) }
    Divider(Modifier.padding(horizontal = Tokens.listPad))
}

@Composable
private fun Thing(line: BriefLine, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = Tokens.rowOne)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp8),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Text(line.title, style = Type.body.copy(fontWeight = FontWeight.Medium), color = palette.fg)
        if (line.why.isNotEmpty()) Text(line.why, style = Type.meta, color = palette.fgMuted)
    }
    TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
}

// What could not be read in the night, with the button that mends it. onLeave closes the sheet when that is on another
// page.
@Composable
private fun NotRead(hub: Hub, broken: Card.Broken, now: Long, onLeave: () -> Unit) = Column(
    Modifier.padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp6),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    val row = broken.row
    // How to go on at the Mac. A tap on it brings the button back.
    var told by remember(row.id) { mutableStateOf<String?>(null) }
    val next = told
    if (next != null) {
        NoteBox(Modifier.clickable(role = Role.Button) { told = null }) {
            NoteLine(next) { StateRing(RingState.Working) }
        }
        return@Column
    }
    val (head, line) = notRead(broken, now)
    NoteBox {
        NoteLine(head) { TileworkIcon("error", null, Tokens.iconSm, tint = palette.err) }
        row.button?.takeIf { !hub.readOnly }?.let { action ->
            val works = hub.setup.busy == row.id
            val run = rememberFix(hub, row, action, onLeave) { told = it }
            Button(if (works) "Working" else fixLabel(action), run, variant = ButtonVariant.Raised, enabled = !works)
        }
    }
    val why = hub.setup.failed?.takeIf { it.first == row.id }?.second
    if (why != null) Text(why, style = Type.meta, color = palette.err)
    if (line.isNotEmpty()) Text(line, style = Type.body, color = palette.fgMuted)
}

@Composable
private fun NoteBox(modifier: Modifier = Modifier, content: @Composable () -> Unit) = Column(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(palette.sunken).then(modifier)
        .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) { content() }

@Composable
private fun NoteLine(text: String, icon: @Composable () -> Unit) = Row(
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    icon()
    Text(text, Modifier.weight(1f), style = Type.body, color = palette.fgMuted)
}
