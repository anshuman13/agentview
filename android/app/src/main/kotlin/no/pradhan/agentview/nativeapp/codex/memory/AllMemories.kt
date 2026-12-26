package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.ChoiceRow
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.PageTitle
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.codex.Row as Fact

// What the filter leaves of the groups, cut at `rows`. A search under All looks through everything, and then names what
// is no memory that chats are told.
private class Found(groups: MemoryGroups, private val show: MemoryShow, private val everything: Boolean, rows: Int) {
    class Part(val heading: String?, val memories: List<Fact>, val folders: List<MemoryFolder>)

    val parts: List<Part>
    val more: Boolean
    val none get() = parts.isEmpty()

    init {
        var room = rows
        var cut = false
        fun <T> fits(all: List<T>): List<T> = all.take(room).also {
            room -= it.size
            cut = cut || it.size < all.size
        }
        fun heading(s: MemoryShow) = s.label.takeIf { everything && s != MemoryShow.All }
        parts = listOf(
            MemoryShow.All to groups.yours,
            MemoryShow.Waiting to groups.waiting,
            MemoryShow.Folders to emptyList(),
            MemoryShow.Retired to groups.retired
        ).filter { shows(it.first) }.map { (s, memories) ->
            val folders = if (s == MemoryShow.Folders) groups.projects else emptyList()
            Part(heading(s), fits(memories), fits(folders))
        }.filter { it.memories.isNotEmpty() || it.folders.isNotEmpty() }
        more = cut
    }

    fun shows(s: MemoryShow) = everything || show == s || (s == MemoryShow.All && show.told)
}

// One search with one filter over the memories and the folders with files on the Mac. A row is the memory alone, on one
// line, and opens its page.
@Composable
internal fun ColumnScope.AllMemories(
    v: MemoryView,
    folders: Loaded<List<MemoryFolder>>,
    load: () -> Unit,
    listed: LazyListState
) {
    ListHead(v)
    val side = v.page.show.profile
    val groups = remember(v.st.facts, folders.data, v.page.query, side) {
        val facts = if (side == null) v.st.facts else v.st.facts.filter { it.profile == side }
        memoryGroups(facts, folders.data.orEmpty(), v.page.query)
    }
    FoundList(v, groups, standsIn(v, folders, load), listed, Modifier.weight(1f))
}

@Composable
private fun ListHead(v: MemoryView) {
    val page = v.page
    PageHeader("", onBack = page::leave) {
        if (v.answers && page.show.told) IconBtn("add", "New memory", { page.open(MemoryPlace.New) })
    }
    PageTitle("All memories")
    if (!v.st.reached) Column(Modifier.padding(horizontal = Tokens.listPad)) { AwayBox(v) }
    MemorySearch(page)
}

// What stands in place of the folders while there are none to show.
@Composable
private fun standsIn(v: MemoryView, folders: Loaded<List<MemoryFolder>>, load: () -> Unit): (@Composable () -> Unit)? {
    val offline = rememberOffline(v.hub)
    val reload by rememberUpdatedState(load)
    LaunchedEffect(offline) { if (!offline && folders.data == null && !folders.busy) reload() }
    return if (folders.data == null) ({ NoFolders(folders, offline, load) }) else null
}

@Composable
private fun FoundList(
    v: MemoryView,
    groups: MemoryGroups,
    noFolders: (@Composable () -> Unit)?,
    listed: LazyListState,
    modifier: Modifier = Modifier
) {
    val page = v.page
    val everything = page.show == MemoryShow.All && page.query.isNotBlank()
    val found = Found(groups, page.show, everything, page.rows)
    val standsIn = noFolders?.takeIf { found.shows(MemoryShow.Folders) }
    val twins = remember(groups) { twins(groups.yours) }
    LazyColumn(modifier, listed) {
        found.parts.forEach { part(it, twins, page) }
        when {
            found.more -> item(key = "more") { ShowMore(page) }
            standsIn != null -> item(key = "folders") { standsIn() }
            found.none -> item(key = "empty") { NoRows(page) }
        }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}

private fun LazyListScope.part(p: Found.Part, twins: Set<String>, page: MemoryPageState) {
    if (p.heading != null) item(key = "group-${p.heading}") { SectionHeader(p.heading) }
    items(p.memories, key = { it.key }) { f ->
        // Work and personal ones with the same words look alike without it.
        val side = profileLabel(f.profile).takeIf { f.key in twins }
        ItemRow(f.str("text").orEmpty(), { page.visit(f.key) }, RowLead.None, time = side, lined = true)
    }
    val twice = p.folders.groupingBy { folderName(it.path) }.eachCount()
    items(p.folders, key = { it.path }) {
        val name = folderName(it.path)
        val parent = folderName(it.path.substringBeforeLast('/')).takeIf { twice.getValue(name) > 1 }
        ItemRow(name, { page.folder = it.path }, RowLead.None, time = parent, lined = true)
    }
}

@Composable
private fun ShowMore(page: MemoryPageState) = Button(
    "Show more",
    { page.rows += LIST_ROWS },
    Modifier.padding(vertical = Tokens.sp4),
    variant = ButtonVariant.Plain
)

@Composable
private fun NoRows(page: MemoryPageState) {
    if (page.query.isBlank()) return EmptyState(page.show.none)
    Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Muted("No memories with those words.")
        Button("Clear search", { page.search("") }, variant = ButtonVariant.Raised)
    }
}

@Composable
private fun MemorySearch(page: MemoryPageState) {
    var filtering by rememberSaveable { mutableStateOf(false) }
    Row(
        Modifier.padding(end = Tokens.listPad),
        Arrangement.spacedBy(Tokens.gapXs),
        Alignment.CenterVertically
    ) {
        SearchField(
            page.query,
            page::search,
            "Search",
            Modifier.weight(1f),
            focus = page.searches,
            raised = true
        )
        Button(
            page.show.label,
            { filtering = true },
            variant = ButtonVariant.Raised,
            size = ButtonSize.Sm,
            opens = true
        )
    }
    if (!filtering) return
    Sheet({ filtering = false }, "Show", padded = false, full = false) {
        MemoryShow.entries.forEach { s ->
            ChoiceRow(s.label, checked = s == page.show, onClick = {
                filtering = false
                page.filter(s)
            })
        }
    }
}

@Composable
private fun NoFolders(folders: Loaded<List<MemoryFolder>>, offline: Boolean, load: () -> Unit) = Column {
    if (!offline && folders.error.isNotEmpty()) {
        ErrorState("Could not load the folders", small = true, raw = folders.error, onRetry = load)
    } else {
        Text(
            if (offline) "The folders need the Mac" else "Loading the folders…",
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
            style = Type.subheadline,
            color = palette.fgMuted
        )
    }
}
