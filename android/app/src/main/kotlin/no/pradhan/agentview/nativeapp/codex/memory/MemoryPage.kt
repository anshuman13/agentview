package no.pradhan.agentview.nativeapp.codex.memory

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.rememberInMemory
import no.pradhan.agentview.nativeapp.app.menu.openMenu
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.overview.GoThroughPage
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.wiki.ClaimTextSheet
import no.pradhan.agentview.nativeapp.codex.wiki.pageProposals
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select

private const val REMEMBER_MAX = 400
private const val REMEMBERED_SHOWN = 7
private const val STALE_TITLE = "Still true?"

// What the page keeps while a folder or Go through is open over it.
private class MemoryPageState(
    val list: LazyListState,
    queryS: MutableState<String>,
    folderS: MutableState<String?>,
    memoryS: MutableState<String?>,
    reviewS: MutableState<String?>,
    openedS: MutableState<List<String>>,
    linkedS: MutableState<Boolean>
) {
    var query by queryS
    var folder by folderS

    // The key of the memory whose own page is open.
    var memory by memoryS

    // The id of the memory Go through begins with; empty for the newest, null when it is closed.
    var review by reviewS

    // The groups that show all their rows.
    var opened by openedS

    // A link opened the memory, so closing it leaves the page.
    var linked by linkedS
    var onBack: () -> Unit = {}

    fun close() {
        if (linked) onBack()
        memory = null
        review = null
    }
}

@Composable
private fun rememberMemoryPage(onBack: () -> Unit) = MemoryPageState(
    rememberLazyListState(),
    rememberSaveable { mutableStateOf("") },
    rememberSaveable { mutableStateOf<String?>(null) },
    rememberSaveable { mutableStateOf<String?>(null) },
    rememberSaveable { mutableStateOf<String?>(null) },
    rememberSaveable { mutableStateOf(emptyList<String>()) },
    rememberSaveable { mutableStateOf(false) }
).also { it.onBack = onBack }

// Everything an agent remembers: your memories from the hub's copy on the phone, and the files on the Mac by folder.
// What waits for your OK is decided in Go through.
@Composable
fun MemoryScreen(hub: Hub, asked: String, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val filter by hub.codexFilter.collectAsStateWithLifecycle()
    val profile = filter.takeIf { it != "all" }
    val (folders, load) = rememberLoad { hub.memoryFolders() }
    val page = rememberMemoryPage(onBack)
    var adding by remember { mutableStateOf(false) }
    AskedMemory(hub, asked, page)
    TellPage {
        val open = hub.codex.state.value.facts.firstOrNull { it.key == page.memory }
        pageText("Memory", if (open != null) "a memory" else page.folder?.substringAfterLast('/')) {
            fact("Open folder", page.folder)
            fact("Open memory", open?.let { "${it.text} (id ${it.id}, ${it.profile})" })
            fact("Search", page.query)
        }
    }
    WhileStarted(hub) { hub.codex.sync() }
    val folder = page.folder
    val review = page.review
    if (folder != null) return FolderPage(hub, folder, load) { page.folder = null }
    if (review != null) return MemoryReview(hub, profile, review, page::close)
    Column(modifier.fillMaxSize()) {
        // Opened from the menu it is a page as the others there; a link leads back.
        val linked = asked.isNotEmpty()
        PageHeader(
            "Memory",
            onBack.takeIf { linked },
            onMenu = hub::openMenu,
            trailing = profile?.let(::profileLabel)
        ) {
            if (!hub.readOnly) IconBtn("add", "Remember", { adding = true })
        }
        MemoryList(hub, profile, folders, load, page) { adding = true }
    }
    if (adding) {
        ClaimTextSheet("Remember", "", "Save", { adding = false }, "What to remember", REMEMBER_MAX, claim = true) {
            hub.rememberInMemory(it, proposalProfile(null, profile))
        }
    }
}

// Opens the memory a link asked for: its page, or Go through at it while it waits for your OK. One that is not here
// leaves the list.
@Composable
private fun AskedMemory(hub: Hub, asked: String, page: MemoryPageState) {
    var taken by rememberSaveable { mutableStateOf(asked.isEmpty()) }
    val loaded by hub.codex.state.select { it.loaded }
    LaunchedEffect(asked, loaded) {
        if (taken || !loaded) return@LaunchedEffect
        val groups = memoryGroups(hub.codex.state.value.facts, emptyList(), "", System.currentTimeMillis())
        page.review = groups.waiting.firstOrNull { it.id == asked }?.id
        page.memory = (groups.yours + groups.stale + groups.retired).firstOrNull { it.id == asked }?.key
        page.linked = page.review != null || page.memory != null
        taken = true
    }
}

// The memories that wait for your OK, one at a time, beginning with the asked one.
@Composable
private fun MemoryReview(hub: Hub, profile: String?, first: String, onClose: () -> Unit) {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    // A link opens its memory also when the filter hides it.
    val waiting = remember(st.facts, profile, first) {
        pageProposals(st.facts, null).filter { matchesProfile(profile, it) || it.id == first }
            .sortedByDescending { it.id == first }.map { Need.Claim(it) }
    }
    val now = remember(st.facts) { System.currentTimeMillis() }
    val replies = remember(hub) {
        ReplyOps(hub.api, hub.writes, hub.codex) { text, undo -> hub.notify(text, undo) }
    }
    BackHandler(onBack = onClose)
    GoThroughPage(hub, st, profile, now, replies, {}, onClose, only = waiting)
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
private fun rememberProfileFacts(hub: Hub, profile: String?): List<Row> {
    val facts by hub.codex.state.select { it.facts }
    return remember(facts, profile) { facts.filter { matchesProfile(profile, it) } }
}

@Composable
private fun MemoryList(
    hub: Hub,
    profile: String?,
    folders: Loaded<List<MemoryFolder>>,
    load: () -> Unit,
    page: MemoryPageState,
    onAdd: () -> Unit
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
    val searching = page.query.isNotBlank()
    var editing by remember { mutableStateOf<Row?>(null) }
    val act = MemoryActs(hub.readOnly, rememberMemoryOps(hub), rememberOpenChat(hub)) { editing = it }
    val projects = Projects(groups.projects, folders, offline && !searching, load) { page.folder = it }
    val nothing = !searching && groups.isEmpty() && !projects.waits
    LazyColumn(Modifier.fillMaxSize(), page.list) {
        if (!nothing) item(key = "search") { SearchField(page.query, { page.query = it }, "Search memories and files") }
        waitingSection(groups.waiting, searching, now) { page.review = it }
        memorySections(groups, page, searching) { MemoryRow(it, act, now) { page.memory = it.key } }
        projectSection(projects, page, searching)
        memorySection("Retired", groups.retired, page, searching, limit = 0) {
            MemoryRow(it, act, now) { page.memory = it.key }
        }
        if (nothing) item(key = "empty") { MemoryEmpty(onAdd.takeIf { !hub.readOnly }) }
        if (searching && groups.isEmpty()) item(key = "no-match") { EmptyState("Nothing matches “${page.query}”") }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
    }
    OpenMemory(hub, page, act, now)
    editing?.let { f ->
        ClaimTextSheet("Edit memory", f.str("text").orEmpty(), "Save", { editing = null }, claim = true) {
            act.ops.edit(f, it)
        }
    }
}

// The open memory's page; one retired, undone or removed elsewhere stays or goes with its row.
@Composable
private fun OpenMemory(hub: Hub, page: MemoryPageState, act: MemoryActs, now: Long) {
    val key = page.memory ?: return
    val facts by hub.codex.state.select { it.facts }
    val f = facts.firstOrNull { it.key == key && !it.deleted && it.str("state") != "rejected" } ?: return
    MemoryItemPage(f, facts, act, now, page::close)
}

// One row for all that waits. A search shows the ones it finds.
private fun LazyListScope.waitingSection(rows: List<Row>, searching: Boolean, now: Long, onReview: (String) -> Unit) {
    if (rows.isEmpty()) return
    if (searching) {
        itemGroup("To approve", rows, { it.key }, true, {}) { f ->
            ItemRow(f.str("text").orEmpty(), { onReview(f.id) }, RowLead.None, line = memoryLine(f, now))
        }
    } else {
        item(key = "waiting") {
            ItemRow(
                "${plural(rows.size, "memory", "memories")} to approve",
                { onReview("") },
                RowLead.None,
                line = rows.first().str("text")
            )
        }
    }
}

private fun LazyListScope.memorySections(
    groups: MemoryGroups,
    page: MemoryPageState,
    searching: Boolean,
    row: @Composable (Row) -> Unit
) {
    memorySection("Remembered", groups.yours, page, searching, REMEMBERED_SHOWN, row)
    memorySection(STALE_TITLE, groups.stale, page, searching, row = row)
}

private fun LazyListScope.memorySection(
    title: String,
    rows: List<Row>,
    page: MemoryPageState,
    searching: Boolean,
    limit: Int = REMEMBERED_SHOWN,
    row: @Composable (Row) -> Unit
) = itemGroup(
    title,
    rows,
    { it.key },
    open = searching || title in page.opened,
    onOpen = { page.opened += title },
    limit = limit,
    more = { if (limit == 0) "Show $it ${title.lowercase()}" else "Show $it more" },
    start = Tokens.listPad,
    row = row
)

// The folders with files on the Mac, and what stands in for them.
private class Projects(
    val rows: List<MemoryFolder>,
    val load: Loaded<List<MemoryFolder>>,
    val offline: Boolean,
    val onRetry: () -> Unit,
    val onOpen: (String) -> Unit
) {
    // The page is not empty yet while it cannot say so.
    val waits get() = rows.isNotEmpty() || (load.data == null && !offline)
}

private fun LazyListScope.projectSection(p: Projects, page: MemoryPageState, searching: Boolean) {
    if (p.offline) {
        item(key = "offline") {
            Text(
                "Project files need the Mac",
                Modifier.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp10, bottom = Tokens.sp2),
                style = Type.subheadline,
                color = av.fgMuted
            )
        }
        return
    }
    if (p.load.data == null && p.load.error.isNotEmpty() && !searching) {
        item(key = "failed") {
            FailedState("Could not load the project files", p.onRetry, details = p.load.error, small = true)
        }
    }
    val twice = p.rows.groupingBy { folderName(it.path) }.eachCount()
    itemGroup(
        "Projects",
        p.rows,
        { it.path },
        open = searching || "Projects" in page.opened,
        onOpen = { page.opened += "Projects" },
        start = Tokens.listPad
    ) {
        val name = folderName(it.path)
        val parent = folderName(it.path.substringBeforeLast('/')).takeIf { twice.getValue(name) > 1 }
        ItemRow(
            name,
            { p.onOpen(it.path) },
            RowLead.None,
            line = listOfNotNull(parent, folderMeta(it)).joinToString(" · ")
        )
    }
}

private fun MemoryGroups.isEmpty() =
    waiting.isEmpty() && yours.isEmpty() && stale.isEmpty() && retired.isEmpty() && projects.isEmpty()

@Composable
private fun MemoryEmpty(onAdd: (() -> Unit)?) = EmptyState(
    "Nothing remembered yet",
    small = false,
    action = onAdd?.let { { Button("Remember something", it) } }
)
