package no.pradhan.agentview.nativeapp.codex.memory

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.rememberInMemory
import no.pradhan.agentview.nativeapp.codex.ShowItem
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.wiki.ClaimTextSheet
import no.pradhan.agentview.nativeapp.codex.wiki.givenPreferences
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.codex.wiki.replacedClaim
import no.pradhan.agentview.nativeapp.codex.wiki.ungivenPreferences
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lazyGroup
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

// What the page keeps while a folder is open over it.
private class MemoryPageState(
    val list: LazyListState,
    queryS: MutableState<String>,
    seekS: MutableState<String?>,
    folderS: MutableState<String?>,
    retiredS: MutableState<Boolean>
) {
    var query by queryS
    var folder by folderS
    var retired by retiredS

    // The memory a link asked for, until the page has scrolled to it.
    var seek by seekS
}

private const val FLASH_MS = 1600L
private const val REMEMBER_MAX = 400

// How many of the current memories a new chat of their profile starts with; null when there are none.
fun reachText(facts: List<HubRow>): String? {
    val groups = memoryGroups(facts, emptyList(), "", 0)
    val all = groups.yours.size + groups.stale.size
    val given = facts.map { it.profile }.distinct().sumOf { givenPreferences(facts, it).given.size }
    return when {
        all == 0 -> null
        given >= all -> if (all == 1) "It reaches new chats" else "All $all reach new chats"
        else -> "$given of $all reach new chats"
    }
}

class MemorySpot(val index: Int, val retired: Boolean)

// Where a memory is in the page's list: the head, then a header and rows per group. `projects` counts the rows under
// Projects, 0 when that group is hidden.
fun memorySpot(g: MemoryGroups, projects: Int, id: String): MemorySpot? {
    var at = 1
    for (rows in listOf(g.waiting, g.yours, g.stale)) {
        val i = rows.indexOfFirst { it.id == id }
        if (i >= 0) return MemorySpot(at + 1 + i, false)
        if (rows.isNotEmpty()) at += 1 + rows.size
    }
    if (projects > 0) at += 1 + projects
    val i = g.retired.indexOfFirst { it.id == id }
    return if (i >= 0) MemorySpot(at + 1 + i, true) else null
}

// Everything an agent remembers: your memories from the hub's copy on the phone, and the files on the Mac by folder.
@Composable
fun MemoryScreen(hub: Hub, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val filter by hub.codexFilter.collectAsStateWithLifecycle()
    val (folders, load) = rememberLoad { hub.memoryFolders() }
    val page = MemoryPageState(
        rememberLazyListState(),
        rememberSaveable { mutableStateOf("") },
        rememberSaveable { mutableStateOf<String?>(null) },
        rememberSaveable { mutableStateOf<String?>(null) },
        rememberSaveable { mutableStateOf(false) }
    )
    val asked by hub.shell.memory.collectAsStateWithLifecycle()
    LaunchedEffect(asked) {
        if (asked != null) {
            page.seek = asked
            page.query = ""
            page.folder = null
            hub.shell.memory.value = null
        }
    }
    WhileStarted(hub) { hub.codex.sync() }
    val folder = page.folder
    if (folder != null) {
        FolderPage(hub, folder, load) { page.folder = null }
        return
    }
    Column(modifier.fillMaxSize()) {
        PageHeader(
            "Memory",
            onBack,
            trailing = filter.takeIf { it != "all" }?.let(::profileLabel),
            icon = "lightbulb"
        ) {
            MoreButton { close -> ShowItem(hub, filter, close) }
        }
        MemoryList(hub, filter.takeIf { it != "all" }, folders, load, page)
    }
}

@Composable
private fun FolderPage(hub: Hub, folder: String, onChange: () -> Unit, onClose: () -> Unit) =
    FolderMemory(hub, folder, onChange = onChange) { title, onBack, scroll, body ->
        BackHandler { (onBack ?: onClose)() }
        Column(Modifier.fillMaxSize()) {
            PageHeader(title ?: folderName(folder), onBack ?: onClose)
            Column(Modifier.weight(1f).verticalScroll(scroll)) {
                body()
                Spacer(Modifier.padding(bottom = Tokens.sp16))
            }
        }
    }

@Composable
private fun rememberProfileFacts(hub: Hub, profile: String?): List<HubRow> {
    val facts by hub.codex.state.select { it.facts }
    return remember(facts, profile) { facts.filter { matchesProfile(profile, it) } }
}

@Composable
private fun MemoryList(
    hub: Hub,
    profile: String?,
    folders: Loaded<List<MemoryFolder>>,
    load: () -> Unit,
    page: MemoryPageState
) {
    val facts = rememberProfileFacts(hub, profile)
    // The page has no clock: times are those of the last change.
    val now = remember(facts) { System.currentTimeMillis() }
    val offline = rememberOffline(hub)
    val reload by rememberUpdatedState(load)
    LaunchedEffect(offline) { if (!offline && folders.data == null && !folders.busy) reload() }
    val groups = remember(facts, folders.data, page.query) {
        memoryGroups(facts, folders.data.orEmpty(), page.query, now)
    }
    val projects = projectRows(groups, folders, offline, page.query.isNotBlank())
    val flash = rememberSeek(groups, projects.size, page)
    val ops = rememberMemoryOps(hub)
    val scope = rememberCoroutineScope()
    val info = MemoryRowInfo(now, hub.readOnly, flash, remember(facts) { ungivenPreferences(facts) }) { id ->
        scope.launch { if (hub.openSaved(id)) hub.link.value = DeepLink(view = "agents") }
    }
    LazyColumn(Modifier.fillMaxSize(), page.list) {
        item(key = "head") { MemoryHead(hub, profile, facts, page.query) { page.query = it } }
        memorySection("Needs your OK", groups.waiting) {
            MemoryRow(it, MemoryKind.Waiting, ops, info, remember(it, facts) { replacedClaim(it, facts) })
        }
        memorySection("You", groups.yours) { MemoryRow(it, MemoryKind.Yours, ops, info) }
        memorySection("Still true?", groups.stale) { MemoryRow(it, MemoryKind.Stale, ops, info) }
        projectSection(projects, load) { page.folder = it }
        retiredSection(groups.retired, page) { MemoryRow(it, MemoryKind.Retired, ops, info) }
        if (groups.isEmpty() && projects.isEmpty()) item(key = "empty") { MemoryEmpty(page.query) }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
}

private fun LazyListScope.projectSection(rows: List<ProjectRow>, load: () -> Unit, onFolder: (String) -> Unit) {
    if (rows.isEmpty()) return
    item(key = "projects") { SectionHeader("Projects", rows.count { it.folder != null }.takeIf { it > 0 }?.toString()) }
    lazyGroup(rows, key = { it.key }) { ProjectRowView(it, load, onFolder) }
}

private fun LazyListScope.retiredSection(
    rows: List<HubRow>,
    page: MemoryPageState,
    row: @Composable (HubRow) -> Unit
) {
    if (rows.isEmpty()) return
    item(key = "retired") {
        SectionHeader("Retired", rows.size.toString(), open = page.retired, onToggle = { page.retired = !page.retired })
    }
    if (page.retired) lazyGroup(rows, key = { it.key }, row = row)
}

private fun LazyListScope.memorySection(title: String, rows: List<HubRow>, row: @Composable (HubRow) -> Unit) {
    if (rows.isEmpty()) return
    item(key = title) { SectionHeader(title, rows.size.toString()) }
    lazyGroup(rows, key = { it.key }, row = row)
}

private fun MemoryGroups.isEmpty() = waiting.isEmpty() && yours.isEmpty() && stale.isEmpty() && retired.isEmpty()

@Composable
private fun MemoryEmpty(query: String) = if (query.isBlank()) {
    EmptyState("Nothing remembered yet", "Rules you state in a chat show here", icon = "lightbulb")
} else {
    EmptyState("Nothing matches “$query”", icon = "search")
}

// Scrolls to the asked memory once the page has it and marks it for a moment; one that is not here leaves the page.
@Composable
private fun rememberSeek(groups: MemoryGroups, projects: Int, page: MemoryPageState): String? {
    var flash by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(page.seek, page.retired) {
        val id = page.seek ?: return@LaunchedEffect
        val spot = memorySpot(groups, projects, id)
        if (spot?.retired == true && !page.retired) {
            page.retired = true
            return@LaunchedEffect
        }
        if (spot != null) {
            flash = id
            page.list.scrollToItem(spot.index)
        }
        page.seek = null
    }
    LaunchedEffect(flash) {
        if (flash != null) {
            delay(FLASH_MS)
            flash = null
        }
    }
    return flash
}

@Composable
private fun MemoryHead(hub: Hub, profile: String?, facts: List<HubRow>, query: String, onQuery: (String) -> Unit) {
    var adding by remember { mutableStateOf(false) }
    val reach = remember(facts) { reachText(facts) }
    Column {
        SearchField(query, onQuery, "Search memories and files")
        if (query.isNotBlank()) return@Column
        Row(
            Modifier.padding(horizontal = Tokens.listPad),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp8),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(reach.orEmpty(), Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
            if (!hub.readOnly) {
                Button(
                    "Remember",
                    { adding = true },
                    variant = ButtonVariant.Filled,
                    size = ButtonSize.Sm,
                    icon = "add"
                )
            }
        }
    }
    if (adding) {
        ClaimTextSheet("Remember", "", "Save", { adding = false }, "What to remember", REMEMBER_MAX, claim = true) {
            hub.rememberInMemory(it, proposalProfile(null, profile))
        }
    }
}

// A row under Projects: a folder, or the one line that stands in for them.
private class ProjectRow(
    val key: String,
    val title: String,
    val meta: String? = null,
    val folder: String? = null,
    val retry: Boolean = false
)

private fun projectRows(
    groups: MemoryGroups,
    folders: Loaded<List<MemoryFolder>>,
    offline: Boolean,
    searching: Boolean
): List<ProjectRow> = when {
    offline -> listOf(ProjectRow("offline", NEEDS_MAC, "Files are not kept on the phone"))
    folders.data != null -> {
        val twice = groups.projects.groupingBy { folderName(it.path) }.eachCount()
        groups.projects.map {
            val name = folderName(it.path)
            val parent = folderName(it.path.substringBeforeLast('/')).takeIf { twice.getValue(name) > 1 }
            ProjectRow(it.path, name, listOfNotNull(parent, folderMeta(it)).joinToString(" · "), it.path)
        }
    }
    searching -> emptyList()
    folders.error.isNotEmpty() -> listOf(ProjectRow("error", "Could not load the files", folders.error, retry = true))
    else -> listOf(ProjectRow("loading", "Loading files…"))
}

@Composable
private fun ProjectRowView(p: ProjectRow, load: () -> Unit, onFolder: (String) -> Unit) = ListRow(
    p.title,
    p.meta,
    leading = p.folder?.let { { AvIcon("folder", null, Tokens.iconMd, tint = av.fgMuted) } },
    muted = p.folder == null,
    onClick = p.folder?.let { { onFolder(it) } },
    trailing = when {
        p.folder != null -> { { Chevron() } }
        p.retry -> { { Button("Retry", load, size = ButtonSize.Sm) } }
        else -> null
    }
)
