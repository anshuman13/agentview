package no.pradhan.agentview.nativeapp.sessions.all

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.NoTabBar
import no.pradhan.agentview.nativeapp.app.hub.loadBin
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.searchMessages
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.MessageHit
import no.pradhan.agentview.nativeapp.chat.boldMatches
import no.pradhan.agentview.nativeapp.chat.messageQuery
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.sessions.SessionDialog
import no.pradhan.agentview.nativeapp.sessions.SessionRows
import no.pradhan.agentview.nativeapp.sessions.sessionGroups
import no.pradhan.agentview.nativeapp.sessions.sign
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.CloseHeader
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FieldLook
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.isoMillis

private const val TYPED_MS = 300L

// Where the search in what was said is.
private enum class Said { Rest, Asking, Failed }

private class Look(val hits: List<MessageHit> = emptyList(), val said: Said = Said.Rest, val retry: () -> Unit = {})

// All chats: one page that finds any chat by its name or by what was said in it, also an archived one, and restores or
// deletes archived ones, one or several at once. With focus you type at once.
@Composable
internal fun AllChats(rows: SessionRows, onBack: () -> Unit, focus: Boolean = false) {
    val hub = rows.hub
    val deeds = hub.archived
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(Filter.All) }
    var choosing by remember { mutableStateOf(false) }
    val look = rememberLook(rows, query)
    val bin by hub.bin.collectAsStateWithLifecycle()
    val every = remember(rows.live, rows.ws, bin) { everyChat(sessionGroups(rows.live, rows.ws), bin.orEmpty()) }
    val shown = remember(every, look, query, filter) { found(every, look.hits, query, filter) }
    LaunchedEffect(Unit) {
        hub.refreshWorkspace()
        hub.loadBin()
    }
    NoTabBar(hub)
    val read = rememberRead(rows, filter == Filter.Archived, query.isNotBlank())
    val picking = deeds.picked != null
    BackHandler(picking) { deeds.picked = null }
    Column(Modifier.fillMaxSize()) {
        if (picking) {
            CloseHeader("${deeds.picked.orEmpty().size} selected", { deeds.picked = null }, title = true)
        } else {
            PageHeader("All chats", onBack) {
                if (filter == Filter.Archived && !hub.readOnly) {
                    ArchivedActions(deeds, any = !bin.isNullOrEmpty(), query)
                }
            }
            if (toolsShown(every, read, query, filter)) {
                Tools(query, { query = it }, filter, focus && filter == Filter.All) { choosing = true }
            }
        }
        Column(Modifier.weight(1f)) { Body(rows, read, shown, look, query, filter) { query = "" } }
        Foot(deeds)
    }
    if (choosing) FilterSheet(filter, { filter = it }, { choosing = false })
    deeds.question?.let { DeleteSheet(it, deeds::answer) }
}

// Without a chat to search they are away, but what you typed or picked stays, so that you can change it.
private fun toolsShown(every: List<AnyChat>, read: Read, query: String, filter: Filter) =
    query.isNotBlank() || filter != Filter.All || read == Read.Yes && every.isNotEmpty()

@Composable
private fun Tools(query: String, onQuery: (String) -> Unit, filter: Filter, focus: Boolean, onFilter: () -> Unit) =
    Row(Modifier.padding(end = Tokens.listPad), verticalAlignment = Alignment.CenterVertically) {
        SearchField(query, onQuery, "Search chats", Modifier.weight(1f), focus, FieldLook.Outlined)
        Button(filter.label, onFilter, trailingIcon = "chevron-down")
    }

// Delete all is there while there is something to delete and you look at all of it.
@Composable
private fun ArchivedActions(deeds: ArchivedDeeds, any: Boolean, query: String) {
    val whole = any && query.isBlank()
    if (whole && deeds.busy == null) Button("Delete all", { deeds.delete(null) }, size = ButtonSize.Sm)
    IconBtn("checklist", "Select chats", { deeds.picked = emptyList() })
}

// Whether the chats the page shows are read. Archived ones are only needed in Archived and in a search.
private enum class Read { Yes, Not, Failed }

@Composable
private fun rememberRead(rows: SessionRows, archived: Boolean, searching: Boolean): Read {
    val hub = rows.hub
    val read by hub.chatsRead.collectAsStateWithLifecycle()
    val failed by hub.chatsFailed.collectAsStateWithLifecycle()
    val bin by hub.bin.collectAsStateWithLifecycle()
    val binFailed by hub.binFailed.collectAsStateWithLifecycle()
    val chats = when {
        archived || read || rows.ws.saved.isNotEmpty() -> Read.Yes
        failed -> Read.Failed
        else -> Read.Not
    }
    val binned = when {
        bin != null || !archived && !searching -> Read.Yes
        binFailed -> Read.Failed
        else -> Read.Not
    }
    return maxOf(chats, binned)
}

// Asks the server which chats have the words, once you stop typing. The names show at once.
@Composable
private fun rememberLook(rows: SessionRows, query: String): Look {
    var look by remember { mutableStateOf(Look()) }
    var turn by remember { mutableIntStateOf(0) }
    val words = messageQuery(query)
    LaunchedEffect(words, turn) {
        look = Look(said = if (words == null) Said.Rest else Said.Asking)
        if (words == null) return@LaunchedEffect
        delay(TYPED_MS)
        look = attempt { Look(rows.hub.searchMessages(words)) }.getOrElse { Look(said = Said.Failed) { turn++ } }
    }
    return look
}

@Composable
private fun Body(
    rows: SessionRows,
    read: Read,
    shown: List<AnyChat>,
    look: Look,
    query: String,
    filter: Filter,
    onClear: () -> Unit
) {
    val hub = rows.hub
    when {
        read == Read.Failed -> EmptyState("The chats could not be loaded.", small = false) {
            Button("Retry", {
                hub.refreshWorkspace(force = true)
                hub.loadBin()
            })
        }
        read == Read.Not -> Loading("Loading…", small = false)
        query.isNotBlank() -> Results(rows, shown, look, query, filter, onClear)
        shown.isEmpty() -> NoChats(rows, filter)
        else -> Groups(rows, shown, filter)
    }
}

@Composable
private fun NoChats(rows: SessionRows, filter: Filter) = EmptyState(filter.nothing, small = false) {
    if (filter == Filter.All && !rows.hub.readOnly) {
        Button("New chat", { rows.dialogs.shown = SessionDialog.New(null) })
    }
}

@Composable
private fun Groups(rows: SessionRows, shown: List<AnyChat>, filter: Filter) {
    // The groups you opened (true) or closed yourself.
    var folds by rememberSaveable(filter) { mutableStateOf(mapOf<String, Boolean>()) }
    val groups = remember(shown) { timeGroups(shown, System.currentTimeMillis()) { it.at } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        for (g in groups) {
            val open = folds[g.label] ?: g.open
            item(key = "group-${g.label}") { GroupFold(g.label, open) { folds = folds + (g.label to !open) } }
            if (open) chats(rows, g.rows, filter)
        }
    }
}

@Composable
private fun GroupFold(label: String, open: Boolean, onFold: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch)
        .clickable(onClickLabel = if (open) "Close" else "Open", onClick = onFold)
        .semantics { heading() }.padding(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    AvIcon(if (open) "chevron-down" else "chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    Text(label, style = Type.subheadline, color = av.fgMuted)
}

private fun LazyListScope.chats(rows: SessionRows, list: List<AnyChat>, filter: Filter, query: String = "") =
    items(list, key = { it.id }) { c ->
        ChatRow(rows, c, filter, query)
        Divider(Modifier.padding(horizontal = Tokens.listPad))
    }

// What a search found, the last used first. The names stand there before what was said is searched.
@Composable
private fun Results(
    rows: SessionRows,
    shown: List<AnyChat>,
    look: Look,
    query: String,
    filter: Filter,
    onClear: () -> Unit
) = LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
    chats(rows, shown, filter, query)
    when {
        look.said == Said.Failed -> item(key = "failed") {
            EmptyState("What was said could not be searched.") { Button("Retry", look.retry) }
        }
        shown.isNotEmpty() -> Unit
        look.said == Said.Asking -> item(key = "asking") { Loading("Searching…") }
        else -> item(key = "none") { EmptyState("No chat matches") { Button("Clear search", onClear) } }
    }
}

@Composable
private fun ChatRow(rows: SessionRows, chat: AnyChat, filter: Filter, query: String) {
    val deeds = rows.hub.archived
    val picked = deeds.picked
    val archived = "Archived".takeIf { chat.archived && filter == Filter.All }
    val line = listOfNotNull(archived, chat.hit?.let { hitLine(it.text, query) }).joinToString(" · ")
    val canPick = filter == Filter.Archived && !rows.hub.readOnly
    ItemRow(
        chat.title.ifBlank { UNTITLED },
        { if (picked == null) rows.open(chat, query) else if (deeds.busy == null) deeds.pick(chat.id) },
        if (picked == null) chat.lead() else RowLead.Tick(chat.id in picked),
        line = line.ifEmpty { null }?.let { boldMatches(it, query) },
        time = usedAt(chat.at, System.currentTimeMillis()),
        middle = true,
        onHold = if (canPick && picked == null) ({ deeds.pick(chat.id) }) else null
    )
}

private fun AnyChat.lead() = state?.sign()?.let { RowLead.Sign(it) } ?: RowLead.Blank

private fun SessionRows.open(chat: AnyChat, query: String) = when {
    chat.hit != null -> openSaved(chat.id, chat.hit.request(chat.id, query))
    chat.entry != null -> open(chat.entry)
    else -> openSaved(chat.id)
}

// Where the chat opens: at the message, which can be in a later session of the chat.
private fun MessageHit.request(chat: String, query: String) =
    FindRequest(chat, query.trim(), isoMillis(at).takeIf { it > 0 }, sessionId.takeIf { it != chat })

// At the foot: what it does now, why that failed, else what can be done with the picked chats.
@Composable
private fun Foot(deeds: ArchivedDeeds) {
    val picked = deeds.picked
    val failed = deeds.failed
    val busy = deeds.busy
    if (picked == null && failed == null && busy == null) return
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch)
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        when {
            busy != null -> Text(busy, style = Type.subheadline, color = av.fgMuted)
            failed != null -> {
                Text(failed.why, Modifier.weight(1f), style = Type.subheadline, color = av.err)
                Button("Retry", failed.retry, size = ButtonSize.Sm)
                IconBtn("close", "Close", { deeds.failed = null })
            }
            picked != null -> {
                val on = picked.isNotEmpty()
                val half = Modifier.weight(1f)
                Button("Restore", { deeds.restore(picked) }, half, ButtonVariant.Filled, enabled = on, fill = true)
                Button("Delete", { deeds.delete(picked) }, half, ButtonVariant.Danger, enabled = on, fill = true)
            }
        }
    }
}

@Composable
private fun FilterSheet(filter: Filter, onPick: (Filter) -> Unit, onDismiss: () -> Unit) =
    Sheet(onDismiss, "Show", padded = false) {
        for (f in Filter.entries) {
            ChoiceRow(f.label, checked = f == filter, onClick = {
                onPick(f)
                onDismiss()
            })
        }
    }

// Cancel is the main button, so that a quick tap deletes nothing.
@Composable
private fun DeleteSheet(asked: Asked, onAnswer: (Boolean) -> Unit) {
    val (title, text) = deleteQuestion(asked.ids?.size, asked.unmerged)
    Sheet({ onAnswer(false) }, title) {
        Text(text, Modifier.padding(bottom = Tokens.sp8), style = Type.body, color = av.fgMuted)
        Button("Cancel", { onAnswer(false) }, variant = ButtonVariant.Filled, fill = true)
        Button("Delete for good", { onAnswer(true) }, variant = ButtonVariant.Danger, fill = true)
    }
}
