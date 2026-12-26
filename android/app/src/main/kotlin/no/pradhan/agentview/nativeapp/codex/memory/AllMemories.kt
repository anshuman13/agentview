package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.ClaimTextSheet
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.FilterSearch
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PageHeading
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// What the filter leaves of the groups. A search under All looks through everything.
private class Found(groups: MemoryGroups, private val show: MemoryShow, searches: Boolean) {
    val everything = show == MemoryShow.All && searches
    val memories = listOf(
        MemoryShow.Waiting to groups.waiting,
        MemoryShow.All to groups.yours,
        MemoryShow.Retired to groups.retired
    ).filter { (s, rows) -> shows(s) && rows.isNotEmpty() }
    val folders = groups.projects.takeIf { shows(MemoryShow.Folders) }.orEmpty()
    val none get() = memories.isEmpty() && folders.isEmpty()

    fun shows(s: MemoryShow) = everything || show == s
}

// One search with one filter over the memories and the folders with files on the Mac.
@Composable
internal fun ColumnScope.AllMemories(
    v: MemoryView,
    folders: Loaded<List<MemoryFolder>>,
    load: () -> Unit,
    onBack: () -> Unit
) {
    val page = v.page
    val offline = rememberOffline(v.hub)
    val reload by rememberUpdatedState(load)
    LaunchedEffect(offline) { if (!offline && folders.data == null && !folders.busy) reload() }
    val groups = remember(v.facts, folders.data, page.query) {
        memoryGroups(v.facts, folders.data.orEmpty(), page.query)
    }
    var editing by remember { mutableStateOf<Row?>(null) }
    val act = MemoryActs(v.hub.readOnly, rememberMemoryOps(v.hub), rememberOpenChat(v.hub)) { editing = it }
    PageHeader("", { page.open(MemoryPlace.Ask) })
    PageHeading("All memories")
    MemorySearch(page)
    val found = Found(groups, page.show, page.query.isNotBlank())
    val standsIn: (@Composable () -> Unit)? = if (found.shows(MemoryShow.Folders) && folders.data == null) {
        { NoFolders(folders, offline, load) }
    } else {
        null
    }
    FoundList(v, found, act, standsIn, Modifier.weight(1f))
    OpenMemory(v, act, onBack)
    editing?.let { f ->
        ClaimTextSheet("Edit memory", f.str("text").orEmpty(), "Save", { editing = null }, claim = true) {
            act.ops.edit(f, it)
        }
    }
}

// standsIn: in place of the folders while there are none to show.
@Composable
private fun FoundList(
    v: MemoryView,
    found: Found,
    act: MemoryActs,
    standsIn: (@Composable () -> Unit)?,
    modifier: Modifier = Modifier
) = LazyColumn(modifier) {
    val page = v.page
    found.memories.forEach { (show, rows) ->
        memories(show.heading.takeIf { found.everything }, rows) { f ->
            MemoryRow(f, act, v.now) { if (show == MemoryShow.Waiting) page.ask(f.key) else page.memory = f.key }
        }
    }
    folderRows("Folders".takeIf { found.everything }, found.folders) { page.folder = it }
    if (standsIn != null) item(key = "folders") { standsIn() }
    if (found.none && standsIn == null) {
        item(key = "empty") { EmptyState(page.nothing) }
    }
    item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
}

@Composable
private fun MemorySearch(page: MemoryPageState) {
    var filtering by rememberSaveable { mutableStateOf(false) }
    FilterSearch(page.query, { page.query = it }, "Search", page.show != MemoryShow.All, {
        filtering = true
    }, focus = page.searches)
    if (!filtering) return
    Sheet({ filtering = false }, "Show", padded = false, full = false) {
        MemoryShow.entries.forEach { s ->
            ChoiceRow(s.label, checked = s == page.show, onClick = {
                filtering = false
                page.show = s
            })
        }
    }
}

// The open memory's page; one retired, undone or removed elsewhere stays or goes with its row.
@Composable
private fun OpenMemory(v: MemoryView, act: MemoryActs, onBack: () -> Unit) {
    val f = v.page.memory?.let(v::find)?.takeIf { it.str("state") != "rejected" } ?: return
    MemoryItemPage(f, v.st.facts, act, v.now) {
        if (v.page.linked) onBack()
        v.page.linked = false
        v.page.memory = null
    }
}

private fun LazyListScope.memories(heading: String?, rows: List<Row>, row: @Composable (Row) -> Unit) {
    if (heading != null) item(key = "group-$heading") { GroupHeading(heading) }
    items(rows, key = { it.key }) { row(it) }
}

private fun LazyListScope.folderRows(heading: String?, rows: List<MemoryFolder>, onOpen: (String) -> Unit) {
    if (rows.isEmpty()) return
    if (heading != null) item(key = "group-$heading") { GroupHeading(heading) }
    val twice = rows.groupingBy { folderName(it.path) }.eachCount()
    items(rows, key = { it.path }) {
        val name = folderName(it.path)
        val parent = folderName(it.path.substringBeforeLast('/')).takeIf { twice.getValue(name) > 1 }
        ItemRow(
            name,
            { onOpen(it.path) },
            RowLead.None,
            line = listOfNotNull(parent, folderMeta(it)).joinToString(" · ")
        )
    }
}

@Composable
private fun NoFolders(folders: Loaded<List<MemoryFolder>>, offline: Boolean, load: () -> Unit) = Column {
    if (!offline && folders.error.isNotEmpty()) {
        FailedState("Could not load the folders", load, details = folders.error, small = true)
    } else {
        Text(
            if (offline) "The folders need the Mac" else "Loading the folders…",
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
            style = Type.subheadline,
            color = av.fgMuted
        )
    }
}
