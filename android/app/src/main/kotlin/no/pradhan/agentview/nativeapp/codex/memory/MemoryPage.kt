package no.pradhan.agentview.nativeapp.codex.memory

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.net.Drafts
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PageHeading
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.rememberLoad

// Ask is the question. The others lie over it: other words for it, one in place of two, a new one and the list. One is
// a memory of the list on its own page, and Edit other words for that.
internal enum class MemoryPlace { Ask, Words, Again, New, All, One, Edit }

// What All memories lists. All is what chats are told; a search under it looks through everything. `profile` narrows it
// to one side.
internal enum class MemoryShow(val label: String, val none: String, val profile: String? = null) {
    All("All", NOTHING),
    Work("Work", NOTHING, WORK),
    Personal("Personal", NOTHING, PERSONAL),
    Waiting("Waiting for you", "No memory waits for you"),
    Folders("Folders", "No folders"),
    Retired("Retired", "Nothing retired");

    // What chats are told, which a new memory joins.
    val told get() = this == All || profile != null
}

private const val NOTHING = "Nothing is remembered yet"

// How many rows the list starts with, and gets more of at once.
internal const val LIST_ROWS = 20

// What the page shows and what is typed on it.
// `drafts` keeps the words when the app is ended.
internal class MemoryPageState(private val drafts: Drafts) {
    var place by mutableStateOf(MemoryPlace.Ask)
        private set

    // The memories the page or its field is about, by their keys.
    var about by mutableStateOf(emptyList<String>())
        private set

    // The suggestion that shows before the others: a link asked for it, or Undo brought it back.
    var first by mutableStateOf<String?>(null)

    var folder by mutableStateOf<String?>(null)

    var query by mutableStateOf("")
        private set
    var show by mutableStateOf(MemoryShow.All)
        private set

    // How many rows the list shows.
    var rows by mutableStateOf(LIST_ROWS)

    // The search has the keyboard as the list opens.
    var searches by mutableStateOf(false)
        private set

    // What is typed for each field, until it is saved.
    private var typed by mutableStateOf(emptyMap<String, String>())

    // An emptied field stays empty while the app runs; the drafts hold only text.
    val words get() = typed[field] ?: drafts.get(draft).ifEmpty { null }

    // A link opened the memory, so Back leaves the page.
    var linked by mutableStateOf(false)
        private set

    // New was pressed on the list, which Back returns to.
    var fromList by mutableStateOf(false)
        private set

    // The new memory has one field, also where it is the first one.
    val field get() = if (about.isEmpty()) NEW_FIELD else (listOf(place.name) + about).joinToString(" ")

    private val draft get() = "memory:$field"

    fun open(to: MemoryPlace, about: List<String> = emptyList(), search: Boolean = false) {
        fromList = to == MemoryPlace.New && place == MemoryPlace.All
        this.about = about
        place = to
        searches = search
        linked = false
    }

    // The list from its top, narrowed to `show`.
    fun list(show: MemoryShow, search: Boolean = false) {
        open(MemoryPlace.All, search = search)
        filter(show)
        query = ""
    }

    fun filter(to: MemoryShow) {
        show = to
        rows = LIST_ROWS
    }

    fun search(words: String) {
        query = words
        rows = LIST_ROWS
    }

    // The page of one memory, over the list as it is.
    fun visit(key: String, link: Boolean = false) {
        open(MemoryPlace.One, listOf(key))
        linked = link
    }

    fun edit(key: String) {
        val link = linked
        open(MemoryPlace.Edit, listOf(key))
        linked = link
    }

    // After an answer on a memory's own page, to the rows that chats are told now.
    fun done() = list(if (show.profile != null) show else MemoryShow.All)

    fun type(text: String) {
        typed = typed + (field to text)
        drafts.set(draft, text)
    }

    fun drop() {
        typed = typed - field
        drafts.set(draft, "")
    }

    // One page back; what was typed is given up.
    fun leave() {
        val key = about.firstOrNull()
        val link = linked
        if (place != MemoryPlace.All && place != MemoryPlace.One) drop()
        when {
            place == MemoryPlace.Edit && key != null -> visit(key, link)
            place == MemoryPlace.One || fromList -> open(MemoryPlace.All)
            else -> open(MemoryPlace.Ask)
        }
    }

    fun saved(): List<String> = listOf(
        place.name, about.joinToString(" "), first.orEmpty(), folder.orEmpty(), query, show.name, "$rows", "$linked",
        "$fromList"
    ) + typed.flatMap { (k, v) -> listOf(k, v) }

    fun restored(s: List<String>) = apply {
        val next = s.iterator()::next
        place = MemoryPlace.valueOf(next())
        about = next().split(' ').filter { it.isNotEmpty() }
        first = next().ifEmpty { null }
        folder = next().ifEmpty { null }
        query = next()
        show = MemoryShow.valueOf(next())
        rows = next().toInt()
        linked = next().toBoolean()
        fromList = next().toBoolean()
        typed = s.drop(SAVED).chunked(2).associate { (k, v) -> k to v }
    }

    private companion object {
        const val NEW_FIELD = "new"
        const val SAVED = 9
    }
}

// What the question is about, and what the buttons do.
internal class MemoryView(
    val hub: Hub,
    val st: CodexState,
    val facts: List<Row>,
    val ask: MemoryAsk,
    val now: Long,
    val page: MemoryPageState,
    val ops: MemoryOps
) {
    val answers get() = st.reached && !hub.readOnly

    // Where a new memory goes: to the side the list showed, else to the one the app shows.
    val profile = page.show.profile?.takeIf { page.fromList } ?: proposalProfile(null, hub.codexFilter.value)

    // The list, which starts with the side the app shows.
    fun list(search: Boolean = false) {
        val side = MemoryShow.entries.firstOrNull { it.profile != null && it.profile == hub.codexFilter.value }
        page.list(side ?: MemoryShow.All, search)
    }

    fun find(key: String) = st.facts.firstOrNull { it.key == key && !it.deleted }
}

@Composable
private fun rememberView(hub: Hub, page: MemoryPageState): MemoryView {
    val filter by hub.codexFilter.collectAsStateWithLifecycle()
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val first = page.first
    val facts = remember(st.facts, filter, first) {
        // A link opens its memory also when the filter hides it.
        val asked = first != null && st.facts.any { it.key == first && it.str("state") == "proposed" && !it.deleted }
        if (asked) st.facts else st.facts.filter { matchesProfile(filter.takeIf { it != "all" }, it) }
    }
    // The page has no clock: times are those of the last change.
    val now = remember(facts) { System.currentTimeMillis() }
    val ask = remember(facts, first, now) { memoryAsk(facts, first, now) }
    val ops = remember(hub, page) {
        MemoryOps(hub.codex, { text, undo -> hub.notify(text, undo) }, onBack = { page.first = it })
    }
    return MemoryView(hub, st, facts, ask, now, page, ops)
}

// What every chat is told, one question at a time, and behind it all of it with the files on the Mac by folder.
@Composable
fun MemoryScreen(hub: Hub, asked: String, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val (folders, load) = rememberLoad { hub.memoryFolders() }
    val page = rememberSaveable(
        saver = listSaver({ it.saved() }, { MemoryPageState(hub.drafts).restored(it) })
    ) { MemoryPageState(hub.drafts) }
    AskedMemory(hub, asked, page)
    TellPage {
        val open = hub.codex.state.value.facts.firstOrNull { it.key == page.about.singleOrNull() }
        pageText("Memory", if (open != null) "a memory" else page.folder?.substringAfterLast('/')) {
            fact("Open folder", page.folder)
            fact("Open memory", open?.let { "${it.text} (id ${it.id}, ${it.profile})" })
            fact("Search", page.query)
        }
    }
    // Read again once the Mac is out of reach, as the page then says itself how old it is.
    val offline by hub.shell.offline.collectAsStateWithLifecycle()
    WhileStarted(hub, offline) { hub.codex.sync() }
    val folder = page.folder
    if (folder != null) return FolderPage(hub, folder, load) { page.folder = null }
    val view = rememberView(hub, page)
    val listed = rememberLazyListState()
    val back = { if (page.linked && page.place == MemoryPlace.One) onBack() else page.leave() }
    BackHandler(page.place != MemoryPlace.Ask, back)
    Column(modifier.fillMaxSize()) {
        when (page.place) {
            // Opened from the menu it is a page as the others there; a link leads back.
            MemoryPlace.Ask -> AskPage(view, folders, onBack.takeIf { asked.isNotEmpty() })
            MemoryPlace.All -> AllMemories(view, folders, load, listed)
            MemoryPlace.One -> OnePage(view, back)
            else -> WordsPage(view)
        }
    }
}

// Opens the memory a link asked for: the question about it while it waits for your OK, else its own page. One that is
// not here leaves the question that waits.
@Composable
private fun AskedMemory(hub: Hub, asked: String, page: MemoryPageState) {
    var taken by rememberSaveable { mutableStateOf(asked.isEmpty()) }
    val st by hub.codex.state.collectAsStateWithLifecycle()
    LaunchedEffect(asked, st.loaded) {
        if (taken || !st.loaded) return@LaunchedEffect
        val groups = memoryGroups(st.facts, emptyList(), "")
        page.first = groups.waiting.firstOrNull { it.id == asked }?.key
        (groups.yours + groups.retired).firstOrNull { it.id == asked }?.let {
            page.visit(it.key, link = true)
        }
        taken = true
    }
}

@Composable
private fun FolderPage(hub: Hub, folder: String, onChange: () -> Unit, onClose: () -> Unit) =
    FolderMemory(hub, folder, onChange = onChange) { shown ->
        val back = shown.onBack ?: onClose
        BackHandler(onBack = back)
        Column(Modifier.fillMaxSize()) {
            PageHeader("", back) {
                if (shown.menu.isNotEmpty()) MoreButton { MenuEntries(shown.menu, it) }
            }
            Column(Modifier.weight(1f).verticalScroll(shown.scroll)) {
                PageHeading(shown.title ?: folderName(folder))
                shown.body(this)
                Spacer(Modifier.padding(bottom = Tokens.sp16))
            }
            shown.foot?.let { foot -> BottomButtons(hub) { foot() } }
        }
    }
