package no.pradhan.agentview.nativeapp.chat.changes

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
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
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.aboveSnacks
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.CHANGES_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.net.reviewCmd
import no.pradhan.agentview.nativeapp.ui.ChatSign
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.langOf

fun Hub.openChanges(chat: String, review: String) = go(Place(CHANGES_ROUTE, review, chat))

private const val ALL = -1

// The changes of a turn, one at a time. Keep and Undo it both lead to the next one, and the last one back to the chat.
// It opens at the first one you have not decided, so the place is the same later and on the Mac. Once each is decided
// it opens at the list of all.
@Composable
internal fun ChangesPage(hub: Hub, chat: String, review: String, onBack: () -> Unit) {
    val files by hub.store.state.select(review) { st -> st.events.firstOrNull { it.id == review }?.files.orEmpty() }
    val all = remember(files) { changesOf(files) }
    if (all.isEmpty()) {
        PageHeader("Changes", onBack = onBack)
        return EmptyState("These changes are no longer kept")
    }
    var at by rememberSaveable(review) { mutableStateOf(nextChange(all) ?: ALL) }
    // The page the list was opened from.
    var from by rememberSaveable(review) { mutableStateOf<Int?>(null) }
    val answers = rememberAnswers(hub, chat, review, all)
    val one = all.getOrNull(at)
    if (one != null) {
        val decide = { action: String -> answers.decide(action, at, { at = it }, onBack) }
        OneChange(hub, one, "${at + 1} of ${all.size}", onBack, decide) {
            from = at
            at = ALL
        }
    } else {
        val back = { from?.let { at = it } ?: onBack() }
        BackHandler(onBack = back)
        AllChanges(hub, all, back, { answers.send(it, null, onBack) }) { at = it }
    }
}

// Sends one answer at a time and goes on once the server has done it. Why it could not be done shows over the buttons,
// and you stay.
private class Answers(val hub: Hub, val chat: String, val review: String, val all: State<List<Change>>) {
    private var going = false

    fun send(action: String, on: Change?, done: () -> Unit) {
        if (going) return
        going = true
        hub.post(reviewCmd(review, action, on?.file?.path, on?.k), chat) { ok ->
            going = false
            if (ok) done()
        }
    }

    fun decide(action: String, at: Int, onGo: (Int) -> Unit, onLast: () -> Unit) {
        val on = all.value.getOrNull(at) ?: return
        send(action, on) {
            if (action == "undo") hub.notify("Undone") { send("back", on) { onGo(at) } }
            nextChange(all.value, at)?.let(onGo) ?: onLast()
        }
    }
}

@Composable
private fun rememberAnswers(hub: Hub, chat: String, review: String, all: List<Change>): Answers {
    val now = rememberUpdatedState(all)
    return remember(hub, chat, review) { Answers(hub, chat, review, now) }
}

@Composable
private fun OneChange(
    hub: Hub,
    change: Change,
    place: String,
    onBack: () -> Unit,
    onDecide: (String) -> Unit,
    onAll: () -> Unit
) = Column(Modifier.fillMaxSize()) {
    val sub = @Composable { OneLine(place, style = Type.meta, color = palette.fgMuted) }
    PageHeader(change.file.path.substringAfterLast('/'), onBack = onBack, subtitle = sub) {
        IconBtn("list-unordered", "All changes", onAll)
    }
    key(change.file.path, change.k) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            Text(change.name, style = Type.title, color = palette.fg)
            Lines(change)
        }
    }
    if (!hub.readOnly) {
        ButtonRow(Modifier.aboveSnacks(hub.shell.snackFloor).padding(vertical = Tokens.sp6)) {
            if (!change.file.binary && change.state != "undone") {
                Button("Undo it", { onDecide("undo") }, Modifier.weight(1f), size = ButtonSize.Lg, fill = true)
            }
            Button(
                "Keep",
                { onDecide("keep") },
                Modifier.weight(1f),
                variant = ButtonVariant.Filled,
                size = ButtonSize.Lg,
                fill = true
            )
        }
    }
}

@Composable
private fun Lines(change: Change) {
    val lines = remember(change) { change.lines }
    if (lines == null) {
        val why = if (change.file.large) "Too large to show, see Changes" else "This file has no lines to show"
        return Text(why, style = Type.body, color = palette.fgMuted)
    }
    val lang = langOf(change.file.path)
    val wide = rememberScrollState()
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(palette.sunken)
            .padding(vertical = Tokens.sp4)
    ) {
        lines.forEach { DiffCodeLine(it, lang, wrap = true, scroll = wide, gutter = Tokens.sp8) }
    }
}

@Composable
private fun AllChanges(
    hub: Hub,
    all: List<Change>,
    onBack: () -> Unit,
    onAll: (String) -> Unit,
    onOpen: (Int) -> Unit
) = Column(Modifier.fillMaxSize()) {
    var asks by remember { mutableStateOf(false) }
    PageHeader("All changes", onBack = onBack)
    LazyColumn(Modifier.weight(1f)) {
        itemsIndexed(all) { i, c ->
            ItemRow(c.name, { onOpen(i) }, sign(c), line = "${c.file.path.substringAfterLast('/')} · ${word(c)}")
        }
    }
    if (!hub.readOnly) AllFoot(hub, all, { asks = true }) { onAll("keep") }
    if (asks) {
        UndoAllSheet(all.size) { yes ->
            asks = false
            if (yes) onAll("undo")
        }
    }
}

@Composable
private fun AllFoot(hub: Hub, all: List<Change>, onUndo: () -> Unit, onKeep: () -> Unit) {
    val undoes = all.any { !it.file.binary && it.state != "undone" }
    val keeps = all.any { it.state == null }
    if (!undoes && !keeps) return
    ButtonRow(Modifier.aboveSnacks(hub.shell.snackFloor).padding(vertical = Tokens.sp6)) {
        val half = Modifier.weight(1f)
        if (undoes) Button("Undo all", onUndo, half, size = ButtonSize.Lg, fill = true)
        if (keeps) Button("Keep all", onKeep, half, ButtonVariant.Filled, ButtonSize.Lg, fill = true)
    }
}

private fun word(c: Change) = when (c.state) {
    null -> "Not looked at"
    "undone" -> "Undone"
    else -> "Kept"
}

private fun sign(c: Change) = when (c.state) {
    null, "undone" -> RowLead.Sign(ChatSign.Ended, word(c))
    else -> RowLead.Sign(ChatSign.Ready, word(c))
}

// Cancel is the main button, so that a quick tap undoes nothing.
@Composable
private fun UndoAllSheet(count: Int, onAnswer: (Boolean) -> Unit) = Sheet({ onAnswer(false) }, undoAllTitle(count)) {
    val them = if (count == 1) "it" else "them"
    Text(
        "You can bring $them back from the chat.",
        Modifier.padding(bottom = Tokens.sp8),
        style = Type.body,
        color = palette.fgMuted
    )
    Button("Cancel", { onAnswer(false) }, variant = ButtonVariant.Filled, fill = true)
    Button("Undo all", { onAnswer(true) }, variant = ButtonVariant.Danger, fill = true)
}
