package no.pradhan.agentview.nativeapp.chat.findings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.aboveSnacks
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.FINDINGS_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.fixFinding
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.app.hub.leaveFinding
import no.pradhan.agentview.nativeapp.chat.allwork.Missing
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.FindingRow
import no.pradhan.agentview.nativeapp.workspace.ReadFindings
import no.pradhan.agentview.nativeapp.workspace.findingKey
import no.pradhan.agentview.nativeapp.workspace.langOf
import no.pradhan.agentview.nativeapp.workspace.rememberFindings

private const val ALL = "all "

// `all` opens the list of them instead of the first.
fun Hub.openFindings(chat: String, target: String, all: Boolean = false) =
    go(Place(FINDINGS_ROUTE, if (all) ALL + target else target, chat))

// What a review found, one at a time and the most serious first. Leave it leads to the next one, Fix it to the chat,
// which starts on it.
@Composable
internal fun FindingsPage(hub: Hub, chat: String, id: String, onBack: () -> Unit) {
    val read = rememberFindings(hub, id.removePrefix(ALL))
    val review = read.review
    // The key of the one on the page, null for the first that waits.
    var at by rememberSaveable(id) { mutableStateOf<String?>(null) }
    var list by rememberSaveable(id) { mutableStateOf(id.startsWith(ALL)) }
    // The list was opened from one of them.
    var over by rememberSaveable(id) { mutableStateOf(false) }
    val one = review?.findings?.let { all -> all.firstOrNull { findingKey(it) == at } ?: all.firstOrNull() }
    if (one != null && !list) {
        val steps = remember(hub, chat) { Steps(hub, chat) }
        OneFinding(hub, one, onBack, {
            steps.leave(review, one, { to -> at = findingKey(to) }, onBack)
        }, { steps.fix(review, one, onBack) }) {
            over = true
            list = true
        }
        return
    }
    val back = { if (over && one != null) list = false else onBack() }
    BackHandler(onBack = back)
    // A search begun while they load stays when they are there.
    AllFindings(hub, chat, read, back, { list = true }) {
        at = findingKey(it)
        list = false
    }
}

// Sends one answer at a time and goes on once the server has it. Why it could not be done shows over the buttons, and
// you stay.
private class Steps(val hub: Hub, val chat: String) {
    private var going = false

    fun leave(review: ReviewFindings, f: Finding, onGo: (Finding) -> Unit, onLast: () -> Unit) {
        if (going) return
        going = true
        val next = nextFinding(review.findings, findingKey(f))
        hub.leaveFinding(chat, review, f, { onGo(f) }) { ok ->
            going = false
            if (ok) next?.let(onGo) ?: onLast()
        }
    }

    fun fix(review: ReviewFindings, f: Finding, onBack: () -> Unit) {
        if (going) return
        going = true
        hub.fixFinding(chat, review, f) { ok ->
            going = false
            if (ok) {
                onBack()
                hub.showChat(chat)
            }
        }
    }
}

@Composable
private fun OneFinding(
    hub: Hub,
    f: Finding,
    onBack: () -> Unit,
    onLeave: () -> Unit,
    onFix: () -> Unit,
    onAll: () -> Unit
) = Column(Modifier.fillMaxSize()) {
    val sub = @Composable { OneLine(f.file.substringAfterLast('/'), style = Type.meta, color = palette.fgMuted) }
    PageHeader("Findings", onBack = onBack, subtitle = sub) { IconBtn("list-unordered", "All findings", onAll) }
    key(findingKey(f)) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            Text(f.summary, style = Type.title, color = palette.fg)
            f.failure?.takeIf { it.isNotBlank() }?.let { Text(it, style = Type.body, color = palette.fg) }
            Lines(f)
        }
    }
    if (!hub.readOnly) {
        ButtonRow(Modifier.aboveSnacks(hub.shell.snackFloor).padding(vertical = Tokens.sp6)) {
            val half = Modifier.weight(1f)
            Button("Leave it", onLeave, half, size = ButtonSize.Lg, fill = true)
            Button("Fix it", onFix, half, ButtonVariant.Filled, ButtonSize.Lg, fill = true)
        }
    }
}

@Composable
private fun Lines(f: Finding) {
    val code = f.code ?: return
    val lang = langOf(f.file)
    val wide = rememberScrollState()
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(palette.sunken)
            .padding(vertical = Tokens.sp4)
    ) {
        code.lines.forEach { DiffCodeLine(DiffLine(' ', it), lang, wrap = true, scroll = wide, gutter = Tokens.sp8) }
    }
}

@Composable
private fun AllFindings(
    hub: Hub,
    chat: String,
    read: ReadFindings,
    onBack: () -> Unit,
    onSearch: () -> Unit,
    onOpen: (Finding) -> Unit
) = Column(Modifier.fillMaxSize()) {
    var query by rememberSaveable { mutableStateOf<String?>(null) }
    val close = { query = null }
    BackHandler(query != null, close)
    val typed = query
    val review = read.review
    if (review == null && read.failed) {
        PageHeader("All findings", onBack = onBack)
        return@Column Missing(NOT_LOADED, read.retry)
    }
    if (typed == null) {
        val search = {
            onSearch()
            query = ""
        }
        PageHeader("All findings", onBack = onBack) { IconBtn("search", "Search the findings", search) }
    } else {
        PageHeader("All findings", onBack = close)
        SearchField(typed, { query = it }, "Search the findings", focus = true)
    }
    when {
        review != null -> FoundFindings(hub, chat, review, typed.orEmpty(), { query = "" }, onOpen)
        read.loading -> Loading("Loading\u2026", small = false)
        else -> EmptyState(noFindings(0), small = false)
    }
}

@Composable
private fun FoundFindings(
    hub: Hub,
    chat: String,
    review: ReviewFindings,
    typed: String,
    onClear: () -> Unit,
    onOpen: (Finding) -> Unit
) {
    val found = remember(review, typed) { findFindings(review.findings, typed) }
    when {
        review.findings.isEmpty() -> EmptyState(noFindings(review.done), small = false)
        found.isEmpty() -> EmptyState("Nothing found", small = false) { Button("Clear search", onClear) }
        else -> LazyColumn(Modifier.fillMaxSize()) {
            items(found) { f ->
                val leave = SwipeAction("Leave", "close") { hub.leaveFinding(chat, review, f) }
                key(findingKey(f)) { FindingRow(f, listOf(leave).filter { !hub.readOnly }) { onOpen(f) } }
            }
        }
    }
}
