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
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.overview.BriefLine
import no.pradhan.agentview.nativeapp.codex.setup.button
import no.pradhan.agentview.nativeapp.codex.setup.fixLabel
import no.pradhan.agentview.nativeapp.codex.setup.rememberFix
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.TallSheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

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
    TallSheet(links.close, "Good morning", { Foot(view, links) }) {
        when (view) {
            BriefView.Loading -> Loading("Loading the brief…")
            BriefView.Failed -> EmptyState("Could not load the brief", "The thread behind it still works") {
                Button("Try again", { scope.launch { sync() } }, variant = ButtonVariant.Filled)
            }
            is BriefView.Quiet ->
                Text(view.line, Modifier.padding(horizontal = Tokens.listPad), style = Type.body, color = av.fg)
            is BriefView.Things -> Things(hub, st, view.lines, now) { line ->
                links.start(cardOf(line, waits))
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
private fun Things(
    hub: Hub,
    st: CodexState,
    lines: List<BriefLine>,
    now: Long,
    onStart: (BriefLine) -> Unit
) {
    brokenNow(hub, st).firstOrNull()?.let { NotRead(hub, it, now) }
    lines.forEach { line ->
        Thing(line) { onStart(line) }
        Divider(Modifier.padding(horizontal = Tokens.listPad))
    }
}

@Composable
private fun Thing(line: BriefLine, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = Tokens.rowOne)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp8),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Text(line.title, style = Type.body.copy(fontWeight = FontWeight.Medium), color = av.fg)
        if (line.why.isNotEmpty()) Text(line.why, style = Type.meta, color = av.fgMuted)
    }
    AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
}

// What could not be read in the night, with the button that mends it.
@Composable
private fun NotRead(hub: Hub, broken: Card.Broken, now: Long) = Column(
    Modifier.padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp6),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    val (head, line) = notRead(broken, now)
    val fix = broken.row.button?.takeIf { !hub.readOnly }?.let { it to rememberFix(hub, broken.row, it) }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
            .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4), verticalAlignment = Alignment.CenterVertically) {
            AvIcon("error", null, Tokens.iconSm, tint = av.err)
            Text(head, Modifier.weight(1f), style = Type.body, color = av.fgMuted)
        }
        fix?.let { (action, run) ->
            val works = hub.setup.busy == broken.row.id
            Button(if (works) "Working" else fixLabel(action), run, variant = ButtonVariant.Raised, enabled = !works)
        }
    }
    val why = hub.setup.failed?.takeIf { it.first == broken.row.id }?.second
    if (why != null) Text(why, style = Type.meta, color = av.err)
    if (line.isNotEmpty()) Text(line, style = Type.body, color = av.fgMuted)
}
