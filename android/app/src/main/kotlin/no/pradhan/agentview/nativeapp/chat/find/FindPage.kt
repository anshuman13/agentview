package no.pradhan.agentview.nativeapp.chat.find

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatDays
import no.pradhan.agentview.nativeapp.app.hub.findInChat
import no.pradhan.agentview.nativeapp.chat.allwork.Missing
import no.pradhan.agentview.nativeapp.chat.boldMatches
import no.pradhan.agentview.nativeapp.chat.transcript.dayName
import no.pradhan.agentview.nativeapp.net.ChatDay
import no.pradhan.agentview.nativeapp.net.FindHit
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.sessions.all.dayText
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The next letter often comes before this.
private const val TYPING_MS = 200L

// Every message of the whole chat with the words you type. A row opens the chat there, and so does a day at its first
// message.
@Composable
internal fun FindPage(hub: Hub, chat: String, provider: String?, find: ChatFind, onClose: () -> Unit) {
    var again by remember { mutableIntStateOf(0) }
    var picks by remember { mutableStateOf(false) }
    val query = find.query.trim()
    LaunchedEffect(chat, query, again) {
        if (!searches(query)) return@LaunchedEffect find.clear()
        if (query != find.of) delay(TYPING_MS)
        find.took(query, hub.findInChat(chat, query))
    }
    val go = { to: GoTo? ->
        if (to != null) {
            find.missed = false
            hub.goTo.value = to
            onClose()
        }
    }
    val close = {
        find.at = null
        find.missed = false
        onClose()
    }
    BackHandler(onBack = close)
    // The pointer input keeps a tap from the chat under it.
    Column(Modifier.fillMaxSize().background(av.bg).pointerInput(Unit) {}) {
        PageHeader("Find in this chat", close) { IconBtn("calendar", "Go to a day", { picks = true }) }
        SearchField(find.query, { find.query = it }, "Find in this chat", focus = true)
        if (find.missed) {
            Text(
                "That part of the chat did not load. Try again.",
                Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                style = Type.body,
                color = av.err
            )
        }
        val hits = find.hits
        when {
            !searches(query) -> Unit
            find.failed && query == find.of -> Missing("The chat could not be searched.") { again++ }
            hits == null -> Loading("Loading\u2026", small = false)
            hits.isEmpty() -> EmptyState("No message has \u201c${find.of}\u201d", small = false) {
                Button("Clear search", { find.query = "" })
            }
            else -> Hits(hits, find.of, providerLabel(provider)) { go(find.goTo(it)) }
        }
    }
    if (picks) {
        DaySheet(hub, chat, find, { picks = false }) {
            picks = false
            find.at = null
            go(GoTo(it.id, it.at, null))
        }
    }
}

@Composable
private fun Hits(hits: List<FindHit>, query: String, agent: String, onPick: (Int) -> Unit) {
    val now = remember(hits) { System.currentTimeMillis() }
    LazyColumn(Modifier.fillMaxSize()) {
        itemsIndexed(hits, key = { _, h -> h.id }) { i, h ->
            Column(
                Modifier.fillMaxWidth().clickable { onPick(i) }
                    .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
            ) {
                OneLine(remember(h.text, query) { boldMatches(h.text, query) }, style = Type.body)
                val who = if (h.who == "user") "You" else agent
                OneLine("$who \u00b7 ${dayText(h.at, now)}", style = Type.meta, color = av.fgMuted)
            }
            Box(Modifier.padding(horizontal = Tokens.listPad)) { Hairline() }
        }
    }
}

@Composable
private fun DaySheet(hub: Hub, chat: String, find: ChatFind, onDismiss: () -> Unit, onPick: (ChatDay) -> Unit) {
    var again by remember { mutableIntStateOf(0) }
    LaunchedEffect(chat, again) {
        val got = hub.chatDays(chat)
        find.daysFailed = got.isFailure
        got.onSuccess { find.days = it }
    }
    val now = remember { System.currentTimeMillis() }
    val days = find.days
    Sheet(onDismiss, "Go to a day", padded = false, full = false) {
        when {
            find.daysFailed && days == null -> Missing("The days could not be loaded.") { again++ }
            days == null -> Loading("Loading\u2026")
            else -> days.forEach { DayRow(dayName(it.at, now)) { onPick(it) } }
        }
    }
}

@Composable
private fun DayRow(text: String, onClick: () -> Unit) = Box(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(onClick = onClick)
        .padding(horizontal = Tokens.listPad),
    contentAlignment = Alignment.CenterStart
) { Text(text, style = Type.body) }
