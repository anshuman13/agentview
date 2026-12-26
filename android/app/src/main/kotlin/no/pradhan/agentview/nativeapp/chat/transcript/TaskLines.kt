package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.WorkArc
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberBeat
import io.github.anshuman13.tilework.rememberNow
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.chat.allwork.openAllWork
import no.pradhan.agentview.nativeapp.chat.running.Now
import no.pradhan.agentview.nativeapp.chat.running.nowLine
import no.pradhan.agentview.nativeapp.chat.running.workTime
import no.pradhan.agentview.nativeapp.codex.memory.MemorySheet
import no.pradhan.agentview.nativeapp.ui.ChatSign
import no.pradhan.agentview.nativeapp.ui.SignIcon
import no.pradhan.agentview.nativeapp.ui.select

// A run of tool steps as one quiet line in words; a tap opens its steps.
// A long press opens the turn's menu with the claims it read and proposed and the memories it wrote.
@Composable
internal fun TaskLines(
    hub: Hub,
    fold: FoldRow.Fold,
    cwd: String,
    live: Boolean,
    onOpenSteps: (String) -> Unit,
) {
    hub.transcriptView.collectAsStateWithLifecycle().value
    hub.chatViews.collectAsStateWithLifecycle().value
    val view = hub.chatView()
    val thinking = fold.thought.takeIf { live || foldOpen(view, "thinking") }.orEmpty()
    if (fold.words.text.isEmpty() && thinking.isEmpty()) return
    var shown by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.gapXs)) {
        if (thinking.isNotEmpty()) ThoughtLine(thinking)
        ClaimLists(hub, fold, cwd, shown) { shown = "" }
        if (fold.words.text.isNotEmpty()) {
            StepsLine(
                fold,
                shown,
                { pick -> shown = pick.takeIf { it != shown }.orEmpty() }
            ) { onOpenSteps(fold.id) }
        }
    }
}

@Composable
private fun ThoughtLine(thinking: String) = Text(
    thinking,
    style = Type.footnote,
    color = palette.fgMuted,
    fontStyle = FontStyle.Italic
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun StepsLine(
    fold: FoldRow.Fold,
    shown: String,
    onPick: (String) -> Unit,
    onOpen: () -> Unit
) {
    val items = claimItems(fold)
    var menu by remember { mutableStateOf(false) }
    val err = palette.err
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).combinedClickable(
            onClickLabel = "Show steps",
            onLongClick = if (items.isEmpty()) null else ({ menu = true }),
            onClick = onOpen
        ).padding(vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text(
            buildAnnotatedString {
                append(fold.words.text)
                if (fold.words.failed > 0) {
                    append(" \u00b7 ")
                    withStyle(SpanStyle(color = err)) { append("${fold.words.failed} failed") }
                }
            },
            Modifier.weight(1f, fill = false),
            style = Type.footnote,
            color = palette.fgMuted
        )
        TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
        Menu(menu, { menu = false }) {
            items.forEach { (list, label) ->
                MenuItem(label, "", {
                    menu = false
                    onPick(list)
                }, checked = shown == list)
            }
        }
    }
}

@Composable
private fun ClaimLists(hub: Hub, fold: FoldRow.Fold, cwd: String, shown: String, onClose: () -> Unit) {
    when (shown) {
        "used" -> UsedClaims(hub, fold.claims)
        "proposed" -> ProposedClaims(hub, fold.proposed)
        "remembered" -> {
            val files by hub.store.state.select { it.session?.instructionFiles.orEmpty() }
            MemorySheet(hub, cwd, files, fold.remembered.singleOrNull(), onClose)
        }
    }
}

@Composable
private fun UsedClaims(hub: Hub, claims: List<Claim>) {
    val facts by hub.codex.state.select { it.facts }
    claims.forEach { c ->
        val used = usedClaim(facts, c)
        val fact = used.open
        val tap = if (fact == null) {
            Modifier
        } else {
            Modifier.heightIn(
                min = Tokens.touchSm
            ).clickable { hub.link.value = DeepLink(codexRoute = claimRoute(fact)) }
        }
        Text(used.text, tap.padding(start = Tokens.sp8), style = Type.footnote, color = palette.fgMuted)
    }
}

@Composable
private fun ProposedClaims(hub: Hub, proposed: List<Proposal>) {
    val facts by hub.codex.state.select { it.facts }
    proposed.forEach { p ->
        Text(
            proposalLine(facts, p),
            Modifier.padding(start = Tokens.sp8),
            style = Type.footnote,
            color = palette.fgMuted
        )
    }
}

// The last line of a chat that works or waits for a command: what runs now, and for how long. A tap opens All work.
@Composable
internal fun Working(hub: Hub, view: ChatView, cwd: String) {
    val session by hub.store.state.select { it.session }
    val line = remember(session, view.events, cwd) { nowLine(session, view.events, cwd) } ?: Now("Working", null)
    val now by rememberNow(line.since != null)
    Row(
        Modifier.gap(Tokens.sp6).fillMaxWidth().heightIn(min = Tokens.touch)
            .clickable(onClickLabel = "Show all work") { session?.let { hub.openAllWork(it.id) } },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        WorkArc(Modifier.size(Tokens.icon), palette.warn)
        Text(line.text, Modifier.weight(1f), style = Type.footnote, color = palette.fgMuted)
        line.since?.let { Text(workTime(now - it), style = Type.footnote, color = palette.fgMuted) }
    }
}

// What the last turn finished, under its reply, and the way to the rest.
@Composable
internal fun FinishedThings(titles: List<String>, onAllWork: () -> Unit) = Column(
    Modifier.fillMaxWidth().padding(top = Tokens.sp4)
) {
    Divider(color = palette.border, thickness = Tokens.hairline)
    Column(Modifier.padding(top = Tokens.sp4)) {
        titles.forEach { title ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = Tokens.touchSm).semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
            ) {
                SignIcon(ChatSign.Ready, label = "Done")
                Text(title, Modifier.weight(1f), style = Type.body, color = palette.fg)
            }
        }
        Box(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(onClick = onAllWork),
            contentAlignment = Alignment.CenterStart
        ) { Text("All work", style = Type.body, color = palette.fgMuted) }
    }
}

// Under a reply you stopped.
@Composable
internal fun StoppedLine() = Row(
    Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    SignIcon(ChatSign.Ended, label = "")
    Text("You stopped it here", Modifier.weight(1f), style = Type.footnote, color = palette.fgMuted)
}

// Two dots that swap which one is bright each second.
@Composable
internal fun WorkDots() {
    val beat = rememberBeat()
    Row(
        Modifier.height(Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.gapXs)
    ) {
        repeat(2) { i ->
            Box(
                Modifier.size(Tokens.sp2).graphicsLayer { alpha = if (beat() % 2 == i) 1f else DOT_REST_ALPHA }
                    .clip(CircleShape).background(palette.fgMuted)
            )
        }
    }
}

private const val DOT_REST_ALPHA = 0.35f
