package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deleteFromBin
import no.pradhan.agentview.nativeapp.app.hub.emptyBin
import no.pradhan.agentview.nativeapp.app.hub.restoreFromBin
import no.pradhan.agentview.nativeapp.app.hub.searchMessages
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.MessageHit
import no.pradhan.agentview.nativeapp.chat.ProjectSheet
import no.pradhan.agentview.nativeapp.chat.RepoChoice
import no.pradhan.agentview.nativeapp.chat.boldMatches
import no.pradhan.agentview.nativeapp.chat.hitText
import no.pradhan.agentview.nativeapp.chat.messageMeta
import no.pradhan.agentview.nativeapp.chat.messageQuery
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.isoMillis
import no.pradhan.agentview.nativeapp.ui.plural

private const val ALL_PROJECTS = "All"

// The search of Sessions: chats by their words, in one project when one is picked or was open, then the messages
// that have the words, then the bin.
@Composable
internal fun SessionSearch(rows: SessionRows, onBack: () -> Unit, inProject: String? = null) {
    var query by rememberSaveable { mutableStateOf("") }
    var project by rememberSaveable { mutableStateOf(inProject) }
    var picking by remember { mutableStateOf(false) }
    val bin = remember { BinState() }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (query.isEmpty() && project == inProject) focus.requestFocus() }
    val groups = remember(rows.live, rows.ws) { sessionGroups(rows.live, rows.ws) }
    val found = remember(groups, query, project) { foundChats(groups, query, project) }
    val hits = rememberMessageHits(rows.hub, query).filter { project == null || rows.projectOf(it.cwd) == project }
    val binned = shownBin(rows, query, project)
    Column(Modifier.fillMaxSize()) {
        PageHeader("Search", onBack)
        SearchField(query, { query = it }, "Search chats", Modifier.focusRequester(focus))
        FactRow("Project", project?.let(::folderName) ?: ALL_PROJECTS, leads = true, onClick = { picking = true })
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
            items(found, key = { it.key }) { rows.Row(it) }
            messageHits(rows, hits, query)
            if (query.isNotBlank() && found.isEmpty() && hits.isEmpty()) {
                item(key = "none") { EmptyState("No chat matches") }
            }
            binRows(rows, binned, bin, query.isBlank())
        }
    }
    if (picking) {
        val projects = groups.all.map { it.project }.distinct().map { RepoChoice(it, folderName(it)) }
        ProjectSheet(projects, project, { project = it }, { picking = false }, ALL_PROJECTS)
    }
    BinDialogs(rows.hub, bin)
}

private fun SessionRows.projectOf(cwd: String) = folderKey(cwd, ws.repos, ws.trees)

@Composable
private fun rememberMessageHits(hub: Hub, filter: String): List<MessageHit> {
    var hits by remember { mutableStateOf(emptyList<MessageHit>()) }
    LaunchedEffect(filter) {
        val q = messageQuery(filter)
        if (q == null) {
            hits = emptyList()
            return@LaunchedEffect
        }
        delay(SEARCH_DEBOUNCE_MS)
        hits = runCatching { hub.searchMessages(q) }.getOrDefault(emptyList())
    }
    return hits
}

private fun LazyListScope.messageHits(rows: SessionRows, hits: List<MessageHit>, query: String) {
    val chats = searchHitRows(hits)
    if (chats.isEmpty()) return
    item(key = "messages") { GroupHeading("Messages") }
    items(chats, key = { "msg-${it.session}" }) { r ->
        val h = r.hit
        val title = remember(rows.ws, r.session) {
            rows.ws.saved.firstOrNull { r.session in it.ownIds() }?.title?.ifBlank { null } ?: h.title
        }
        ItemRow(
            boldMatches(hitText(h.text), query),
            {
                val at = isoMillis(h.at).takeIf { it > 0 }
                rows.openSaved(r.session, FindRequest(r.session, query.trim(), at, r.sub))
            },
            RowLead.Blank,
            line = messageMeta(h.copy(title = title), System.currentTimeMillis())
        )
    }
}

private class BinState {
    var open by mutableStateOf(false)
    var emptying by mutableStateOf(false)
    var restoring by mutableStateOf<BinnedSession?>(null)
    var deleting by mutableStateOf<BinnedSession?>(null)
}

@Composable
private fun shownBin(rows: SessionRows, query: String, project: String?): List<BinnedSession> {
    val bin by rows.hub.bin.collectAsStateWithLifecycle()
    return remember(bin, rows.ws, query, project) {
        val here = bin.filter { project == null || rows.projectOf(it.cwd) == project }
        binMatches(query, here) { folderName(rows.projectOf(it.cwd)) }
    }
}

// The archived chats, folded behind "Show N in the bin". A tap restores one, after a question.
private fun LazyListScope.binRows(rows: SessionRows, shown: List<BinnedSession>, bin: BinState, all: Boolean) {
    if (shown.isEmpty()) return
    val can = !rows.hub.readOnly
    item(key = "bin") { MoreRow(binToggle(bin.open, shown.size), { bin.open = !bin.open }) }
    if (!bin.open) return
    items(shown, key = { "bin-${it.sessionId}" }) { b ->
        ItemRow(
            b.title.ifBlank { UNTITLED },
            { if (can) bin.restoring = b },
            RowLead.Blank,
            line = metaLine(folderName(rows.projectOf(b.cwd)), b.until?.let { binLeft(b.deletedAt) }),
            menu = if (can) {
                { close ->
                    MenuItem("Restore", "discard", {
                        close()
                        rows.hub.restoreFromBin(b.sessionId)
                    })
                    MenuSeparator()
                    MenuItem("Delete for good", "trash", {
                        close()
                        bin.deleting = b
                    }, danger = true)
                }
            } else {
                null
            }
        )
    }
    if (can && all) item(key = "bin-empty") { MoreRow("Empty bin", { bin.emptying = true }) }
}

@Composable
private fun BinDialogs(hub: Hub, bin: BinState) {
    if (bin.emptying) {
        val chats by hub.bin.collectAsStateWithLifecycle()
        ConfirmDialog(
            "Empty the bin?",
            "${plural(chats.size, "chat")}\n\nThe transcripts are removed permanently.",
            "Empty bin",
            { hub.emptyBin() },
            onDismiss = { bin.emptying = false }
        )
    }
    bin.restoring?.let { b ->
        ConfirmDialog(
            "Restore this chat?",
            "${b.title.ifBlank { UNTITLED }}\n\nIt goes back to Sessions.",
            "Restore",
            { hub.restoreFromBin(b.sessionId) },
            danger = false,
            onDismiss = { bin.restoring = null }
        )
    }
    bin.deleting?.let { b ->
        ConfirmDialog(
            "Delete this chat?",
            "${b.title.ifBlank { UNTITLED }}\n\nThe transcript is removed permanently.",
            "Delete",
            { hub.deleteFromBin(b.sessionId) },
            onDismiss = { bin.deleting = null }
        )
    }
}

private const val SEARCH_DEBOUNCE_MS = 400L
