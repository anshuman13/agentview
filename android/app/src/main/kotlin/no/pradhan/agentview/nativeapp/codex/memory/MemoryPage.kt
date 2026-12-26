package no.pradhan.agentview.nativeapp.codex.memory

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.rememberLoad

// Ask is the question. The others lie over it: other words for a memory, one in place of two, a new one and the list.
internal enum class MemoryPlace { Ask, Words, Again, New, All }

// What All memories lists. All is what chats are told; a search under it looks through everything.
internal enum class MemoryShow(val label: String, val heading: String, val none: String) {
    All("All", "Remembered", "Nothing is remembered yet"),
    Waiting("Waiting for you", "Waiting for you", "No memory waits for you"),
    Folders("Folders", "Folders", "No folders"),
    Retired("Retired", "Retired", "Nothing retired")
}

// What the page shows and what is typed on it.
internal class MemoryPageState {
    var place by mutableStateOf(MemoryPlace.Ask)
        private set

    // The memories the field is about, by their keys.
    var about by mutableStateOf(emptyList<String>())
        private set

    // The suggestion that shows before the others: a link asked for it, or Undo brought it back.
    var first by mutableStateOf<String?>(null)

    var folder by mutableStateOf<String?>(null)

    // The key of the memory whose own page is open over the list.
    var memory by mutableStateOf<String?>(null)
    var query by mutableStateOf("")
    var show by mutableStateOf(MemoryShow.All)

    // What the list says when it has no rows.
    val nothing get() = if (query.isBlank()) show.none else "Nothing matches “$query”"

    // The search has the keyboard as the list opens.
    var searches by mutableStateOf(false)
        private set

    // What is typed for each field, until it is saved.
    var typed by mutableStateOf(emptyMap<String, String>())

    // A link opened the memory, so closing it leaves the page.
    var linked by mutableStateOf(false)

    // The new memory has one field, also where it is the first one.
    val field get() = if (about.isEmpty()) NEW_FIELD else (listOf(place.name) + about).joinToString(" ")

    fun open(to: MemoryPlace, about: List<String> = emptyList(), search: Boolean = false) {
        this.about = about
        place = to
        searches = search
        query = ""
        show = MemoryShow.All
    }

    // The question about this suggestion.
    fun ask(key: String) {
        first = key
        open(MemoryPlace.Ask)
    }

    fun type(text: String) { typed = typed + (field to text) }

    fun drop() { typed = typed - field }

    // Back to the question; what was typed for it is given up.
    fun leave() {
        if (place != MemoryPlace.All) drop()
        open(MemoryPlace.Ask)
    }

    fun saved(): List<String> = listOf(
        place.name, about.joinToString(" "), first.orEmpty(), folder.orEmpty(), memory.orEmpty(), query, show.name,
        "$linked"
    ) + typed.flatMap { (k, v) -> listOf(k, v) }

    fun restored(s: List<String>) = apply {
        val next = s.iterator()::next
        place = MemoryPlace.valueOf(next())
        about = next().split(' ').filter { it.isNotEmpty() }
        first = next().ifEmpty { null }
        folder = next().ifEmpty { null }
        memory = next().ifEmpty { null }
        query = next()
        show = MemoryShow.valueOf(next())
        linked = next().toBoolean()
        typed = s.drop(SAVED).chunked(2).associate { (k, v) -> k to v }
    }

    private companion object {
        const val NEW_FIELD = "new"
        const val SAVED = 8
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

    // Where a new memory goes.
    val profile = proposalProfile(null, hub.codexFilter.value)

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
        saver = listSaver({ it.saved() }, { MemoryPageState().restored(it) })
    ) { MemoryPageState() }
    AskedMemory(hub, asked, page)
    WhileStarted(hub) { hub.codex.sync() }
    val folder = page.folder
    if (folder != null) return FolderPage(hub, folder, load) { page.folder = null }
    val view = rememberView(hub, page)
    BackHandler(page.place != MemoryPlace.Ask && page.memory == null, page::leave)
    Column(modifier.fillMaxSize()) {
        when (page.place) {
            // Opened from the menu it is a page as the others there; a link leads back.
            MemoryPlace.Ask -> AskPage(view, folders, onBack.takeIf { asked.isNotEmpty() })
            MemoryPlace.All -> AllMemories(view, folders, load, onBack)
            else -> WordsPage(view)
        }
    }
}

// Opens the memory a link asked for: the question about it while it waits for your OK, else its page over the list. One
// that is not here leaves the question that waits.
@Composable
private fun AskedMemory(hub: Hub, asked: String, page: MemoryPageState) {
    var taken by rememberSaveable { mutableStateOf(asked.isEmpty()) }
    val st by hub.codex.state.collectAsStateWithLifecycle()
    LaunchedEffect(asked, st.loaded) {
        if (taken || !st.loaded) return@LaunchedEffect
        val groups = memoryGroups(st.facts, emptyList(), "")
        page.first = groups.waiting.firstOrNull { it.id == asked }?.key
        (groups.yours + groups.retired).firstOrNull { it.id == asked }?.let {
            page.open(MemoryPlace.All)
            page.memory = it.key
            page.linked = true
        }
        taken = true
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
