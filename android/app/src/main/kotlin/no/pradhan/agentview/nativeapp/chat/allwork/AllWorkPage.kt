package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.work.openOver
import no.pradhan.agentview.nativeapp.net.WorkRow
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChatSign
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

private enum class Look { All, Failed, Search }

// Every agent, command and side chat of a chat, what runs first. A row opens its own page.
@Composable
internal fun AllWorkPage(hub: Hub, chat: String, onBack: () -> Unit) {
    KeepAllWork(hub, chat)
    val rows = hub.allWork.of(chat)
    var look by rememberSaveable { mutableStateOf(Look.All) }
    var query by rememberSaveable { mutableStateOf("") }
    val all = {
        look = Look.All
        query = ""
    }
    BackHandler(look != Look.All) { all() }
    Column(Modifier.fillMaxSize()) {
        when (look) {
            Look.All -> AllHeader(hub, chat, rows.orEmpty(), onBack) { look = it }
            Look.Failed -> PageHeader("All work", all, subtitle = { Sub("Failed") })
            Look.Search -> {
                PageHeader("Search in the work", all)
                SearchField(query, { query = it }, "Search in the work", focus = true)
            }
        }
        when {
            rows == null -> NotRead(hub, chat)
            rows.isEmpty() -> EmptyState("Nothing has run in this chat yet", small = false)
            else -> WorkList(hub, chat, picked(rows, query, look == Look.Failed), look)
        }
    }
}

@Composable
private fun AllHeader(hub: Hub, chat: String, rows: List<WorkRow>, onBack: () -> Unit, onLook: (Look) -> Unit) {
    val title by hub.store.state.select(chat) { st -> st.live.firstOrNull { it.id == chat }?.title.orEmpty() }
    val stops = ordered(rows).filter { it.stop }
    val stopAll = rememberStopAll(hub, chat, stops)
    PageHeader("All work", onBack, subtitle = if (title.isBlank()) null else ({ Sub(title) })) {
        if (rows.isEmpty()) return@PageHeader
        IconBtn("search", "Search in the work", { onLook(Look.Search) })
        MoreButton { close ->
            MenuItem("Failed", "error", {
                close()
                onLook(Look.Failed)
            }, enabled = rows.any { it.state == "failed" })
            MenuItem("Stop all", "debug-stop", {
                close()
                stopAll()
            }, danger = true, enabled = stops.isNotEmpty() && !hub.readOnly)
        }
    }
}

// One piece stops at once. More are named first.
@Composable
private fun rememberStopAll(hub: Hub, chat: String, stops: List<WorkRow>): () -> Unit {
    var asks by remember(chat) { mutableStateOf<List<WorkRow>>(emptyList()) }
    if (asks.isNotEmpty()) {
        StopSheet(asks.map { it.title }) { yes ->
            // What ended meanwhile is left alone.
            if (yes) stops.filter { r -> asks.any { it.id == r.id } }.forEach(hub::stopRow)
            asks = emptyList()
        }
    }
    return { if (stops.size == 1) hub.stopRow(stops.single()) else asks = stops }
}

// Cancel is the main button, so that a quick tap stops nothing.
@Composable
private fun StopSheet(titles: List<String>, onAnswer: (Boolean) -> Unit) =
    Sheet({ onAnswer(false) }, "Stop everything in this chat?") {
        Text(stopText(titles), Modifier.padding(bottom = Tokens.sp8), style = Type.body, color = av.fgMuted)
        Button("Cancel", { onAnswer(false) }, variant = ButtonVariant.Filled, fill = true)
        Button("Stop all", { onAnswer(true) }, variant = ButtonVariant.Danger, fill = true)
    }

@Composable
internal fun Sub(text: String) = OneLine(text, style = Type.meta, color = av.fgMuted)

@Composable
private fun NotRead(hub: Hub, chat: String) {
    val scope = rememberCoroutineScope()
    if (!hub.allWork.failed(chat)) return Loading("Loading\u2026", small = false)
    Missing("The work could not be loaded.") { scope.launch { hub.allWork.refresh(chat) } }
}

// One line on what could not be loaded, with Retry.
@Composable
internal fun Missing(text: String, onRetry: () -> Unit) = Column(
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp8),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
) {
    Text(text, style = Type.body, color = av.fgMuted)
    Button("Retry", onRetry)
}

@Composable
private fun WorkList(hub: Hub, chat: String, rows: List<WorkRow>, look: Look) {
    val clock = rememberNow(rows.any { it.live })
    val groups = remember(rows, look) { if (look == Look.All) rows.groupBy { it.group } else mapOf(null to rows) }
    if (rows.isEmpty()) return EmptyState("Nothing found")
    LazyColumn(Modifier.fillMaxSize()) {
        for ((group, some) in groups) {
            if (group != null) item(key = group.name) { GroupHeading(group.head, muted = true) }
            items(some, key = { it.id }) {
                Row(hub, chat, it) { clock.value }
                Box(Modifier.padding(end = Tokens.listPad)) { Hairline() }
            }
        }
    }
}

@Composable
private fun Row(hub: Hub, chat: String, r: WorkRow, now: () -> Long) {
    val open = {
        when {
            r.kind != "side" && r.kind != "build" -> hub.openPiece(chat, r.id)
            r.chat != null -> hub.openOver(r.chat)
            else -> hub.openSavedChat(chat, r.id)
        }
    }
    val stop: (@Composable () -> Unit)? = if (r.stop) ({ StopButton(hub, r) }) else null
    ItemRow(r.title, open, sign(r), time = rowTime(r, now()), middle = true, trailing = stop)
}

@Composable
internal fun StopButton(hub: Hub, r: WorkRow) =
    IconBtn("debug-stop", "Stop ${r.title}", { hub.stopRow(r) }, enabled = !hub.readOnly)

private fun sign(r: WorkRow) = when (r.state) {
    "needs" -> RowLead.Sign(ChatSign.NeedsYou)
    "running" -> RowLead.Sign(ChatSign.Working)
    "failed" -> RowLead.Sign(ChatSign.Stopped, "Failed")
    "stopped" -> RowLead.Sign(ChatSign.Ended)
    else -> RowLead.Sign(ChatSign.Ready, "Done")
}
