package no.pradhan.agentview.nativeapp.chat.outline

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatOutline
import no.pradhan.agentview.nativeapp.app.hub.jumpTo
import no.pradhan.agentview.nativeapp.chat.runningText
import no.pradhan.agentview.nativeapp.chat.sheetHeight
import no.pradhan.agentview.nativeapp.chat.transcript.dayName
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.RowLabel
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.keepScrollInside
import no.pradhan.agentview.nativeapp.ui.plural

// The chat as a list, one row per prompt, newest first. A tap goes to that turn, loading older messages when needed.
@Composable
internal fun OutlineSheet(
    hub: Hub,
    live: LiveChat,
    running: Boolean,
    events: List<ChatEvent>,
    earlier: Int,
    onDismiss: () -> Unit
) {
    val (rows, partial) = rememberOutline(hub, live.id, running, events, earlier)
    var query by remember { mutableStateOf<String?>(null) }
    Sheet(onDismiss, live.title.ifBlank { UNTITLED }, padded = false, action = {
        SearchToggle(query != null) { on -> query = if (on) "" else null }
    }) {
        query?.let { q -> OutlineSearch(q) { query = it } }
        if (partial) {
            Text(
                "Loaded messages only",
                Modifier.padding(horizontal = Tokens.listPad),
                style = Type.footnote,
                color = av.fgMuted
            )
        }
        TurnList(rows, query.orEmpty(), if (running) runningText(live) else null) { id ->
            onDismiss()
            hub.jumpTo(live.id, id)
        }
    }
}

// The rows, and whether they cover the loaded messages only. Those show at once; the host's list of the whole chat
// takes their place.
@Composable
private fun rememberOutline(
    hub: Hub,
    chat: String,
    running: Boolean,
    events: List<ChatEvent>,
    earlier: Int
): Pair<List<OutlineRow>, Boolean> {
    var state by remember(chat) { mutableStateOf(outline(events) to false) }
    LaunchedEffect(chat, running) {
        attempt { hub.chatOutline(chat) }
            .onSuccess { state = it to false }
            .onFailure { state = outline(events) to (earlier > 0) }
    }
    return state
}

@Composable
private fun SearchToggle(on: Boolean, onToggle: (Boolean) -> Unit) =
    if (on) IconBtn("close", "Close search", { onToggle(false) }) else IconBtn("search", "Search", { onToggle(true) })

@Composable
private fun OutlineSearch(query: String, onQuery: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    SearchField(query, onQuery, "Search prompts and results", Modifier.focusRequester(focus))
}

// `working` is what the running turn does now, null when none runs.
@Composable
private fun TurnList(rows: List<OutlineRow>, query: String, working: String?, onTurn: (String) -> Unit) {
    var filter by remember { mutableStateOf(OutlineFilter.All) }
    val shown = remember(rows, filter, query) { outlineRows(rows, filter, query) }
    val days = remember(shown) {
        val now = System.currentTimeMillis()
        shown.groupBy { dayName(it.at, now) }.toList()
    }
    val newest = rows.lastOrNull()?.id
    LazyColumn(Modifier.fillMaxWidth().height(sheetHeight()).keepScrollInside()) {
        item(key = "chips") {
            ChipRow {
                OutlineFilter.entries.forEach { f ->
                    Chip("${f.label} ${rows.count(f.has)}", { filter = f }, on = f == filter)
                }
            }
        }
        if (shown.isEmpty()) {
            item(key = "empty") { EmptyState(if (rows.isEmpty()) "No prompts yet" else "No matches") }
        }
        days.forEach { (day, list) ->
            item(key = "day:$day") { SectionHeader(day) }
            items(list, key = { it.id }) { r -> TurnRow(r, working.takeIf { r.id == newest }) { onTurn(r.id) } }
        }
    }
}

@Composable
private fun TurnRow(r: OutlineRow, working: String?, onClick: () -> Unit) {
    val color = when {
        r.asked -> av.needsYou
        working != null -> av.agent
        else -> av.metaFg
    }
    val meta = buildAnnotatedString {
        withStyle(SpanStyle(color = color)) {
            append(if (r.asked || working == null) r.outcome else working)
        }
        if (r.files > 0) {
            if (length > 0) append(" · ")
            append(plural(r.files, "file"))
        }
    }
    ListRow(
        r.text,
        meta,
        clamp = ROW_TITLE_LINES,
        trailing = { RowLabel(clock(r.at)) },
        onClick = onClick
    )
}
