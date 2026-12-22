package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

// Pinned under the chat header while a build this chat started is open; a tap opens the build chat,
// Open spec its spec in the file panel, Build all or Resume sends the run on without opening its chat.
@Composable
fun BuildBar(
    hub: Hub,
    sessionId: String?,
    events: List<ChatEvent>,
    openSpec: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    if (sessionId == null) return
    var builds by remember(sessionId) { mutableStateOf<List<SpawnedBuild>>(emptyList()) }
    val started = remember(events) { events.count { it.kind == "tool_use" && it.name == BUILD_TOOL } }
    val rows = buildRows(openBuilds(builds))
    val open = rows.isNotEmpty()
    val scope = rememberCoroutineScope()
    LaunchedEffect(sessionId, started, open) {
        pollBuilds(hub.api, sessionId, again = open) { builds = it }
    }
    if (!open) return
    // A header row folds the bar to one line, so the builds never crowd out the chat. It opens on its own only while a
    // build waits on you; what you picked is kept per chat.
    var picked by rememberSaveable(sessionId) { mutableStateOf<Boolean?>(null) }
    val shown = picked ?: rows.any { it.needs }
    Column(modifier) {
        BuildBarHead(rows.size, rows.count { it.needs }, shown) { picked = !shown }
        if (shown) {
            BuildBarRows(
                rows,
                onOpen = { b ->
                    val chat = b.chatId?.takeIf { id -> hub.store.state.value.live.any { it.id == id } }
                    if (chat != null) hub.open(chat) else scope.launch { hub.openSaved(b.sessionId) }
                },
                onResume = { r -> hub.post(runCmd(r.run, "resume"), r.chat) },
                openSpec = openSpec,
            )
        } else {
            Hairline()
        }
    }
}

@Composable
private fun BuildBarHead(count: Int, needs: Int, shown: Boolean, onToggle: () -> Unit) {
    ListRow(
        buildsTitle(count),
        null,
        compact = true,
        state = { if (needs > 0) Badge("$needs need you", BadgeTone.Waiting) },
        trailing = { AvIcon(if (shown) "chevron-up" else "chevron-down", if (shown) "Hide builds" else "Show builds") },
        onClick = onToggle,
    )
}

// One wrapped row per build, the first three with Show all, never taller than a third of the screen (it scrolls
// inside).
@Composable
fun BuildBarRows(
    rows: List<BuildRow>,
    onOpen: (BuildRow) -> Unit,
    onResume: (BuildCardResume) -> Unit,
    openSpec: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    var all by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf(emptySet<String>()) }
    val cap = LocalConfiguration.current.screenHeightDp.dp / THIRD
    Column(modifier.heightIn(max = cap).verticalScroll(rememberScrollState())) {
        for (b in if (all) rows else rows.take(FIRST)) {
            val key = b.resume?.let { "${it.run}:${b.status}" }
            BuildBarRow(
                b,
                resume = b.resume?.takeIf { key !in sent },
                onResume = { r ->
                    onResume(r)
                    key?.let { sent = sent + it }
                },
                openSpec = openSpec,
                onOpen = { onOpen(b) },
            )
        }
        if (rows.size > FIRST) {
            Button(
                if (all) "Show less" else "Show all ${rows.size}",
                { all = !all },
                variant = ButtonVariant.Plain,
                size = ButtonSize.Sm
            )
        }
    }
    Hairline()
}

@Composable
private fun BuildBarRow(
    b: BuildRow,
    resume: BuildCardResume?,
    onResume: (BuildCardResume) -> Unit,
    openSpec: (String) -> Unit,
    onOpen: () -> Unit
) {
    val muted = av.fgMuted
    // Title and meta as one wrapped line, the meta muted after the title.
    val line = buildAnnotatedString {
        withStyle(SpanStyle(fontWeight = FontWeight.Medium)) { append(b.title) }
        if (b.meta.isNotEmpty()) withStyle(SpanStyle(color = muted)) { append(" · ${b.meta}") }
    }
    ListRow(
        line,
        compact = true,
        leading = { AvIcon("tools", null, Tokens.iconSm) },
        // The state and the actions under the line, so the line and the buttons keep the row's width on a phone.
        below = {
            Badge(b.status, if (b.needs) BadgeTone.Waiting else BadgeTone.Quiet)
            resume?.let { r -> Button(r.label, { onResume(r) }, variant = ButtonVariant.Gray, size = ButtonSize.Sm) }
            b.spec?.let { spec ->
                Button("Open spec", { openSpec(spec) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
            }
        },
        onClick = onOpen,
    )
}

private const val FIRST = 3
private const val THIRD = 3
