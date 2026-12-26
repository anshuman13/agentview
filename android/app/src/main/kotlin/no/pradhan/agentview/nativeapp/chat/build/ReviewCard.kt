package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.review
import no.pradhan.agentview.nativeapp.chat.composer.Answer
import no.pradhan.agentview.nativeapp.chat.composer.Change
import no.pradhan.agentview.nativeapp.chat.composer.ChangePage
import no.pradhan.agentview.nativeapp.chat.composer.DiffView
import no.pradhan.agentview.nativeapp.chat.composer.Primary
import no.pradhan.agentview.nativeapp.chat.composer.ReadPart
import no.pradhan.agentview.nativeapp.chat.composer.chatName
import no.pradhan.agentview.nativeapp.chat.composer.pageName
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ReviewFile
import no.pradhan.agentview.nativeapp.net.ReviewHunk
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.MAX_DIFF_LINES
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.langOf

private const val READ = "Read the change"
private val REVIEW_STATE = mapOf("kept" to "Kept", "undone" to "Undone")

@Composable
private fun ReviewActions(keep: String, undo: String?, state: String?, onKeep: () -> Unit, onUndo: () -> Unit) {
    if (state != null) {
        Text(REVIEW_STATE[state] ?: state, style = Type.footnote, color = av.fgMuted)
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            Button(keep, onKeep, variant = ButtonVariant.Filled, size = ButtonSize.Sm)
            if (undo != null) Button(undo, onUndo, size = ButtonSize.Sm)
        }
    }
}

private val ReviewHunk.lines get() = del.map { DiffLine('-', it) } + add.map { DiffLine('+', it) }

// The card stops before its end, so it is kept from its page.
private val ReviewHunk.cut get() = state == null && del.size + add.size > MAX_DIFF_LINES

// What the page shows, and what Keep and Undo at its end do.
private class Reading(val name: String, val parts: List<ReadPart>, val keep: String, val act: (String) -> Unit)

private fun parts(f: ReviewFile, hunks: List<ReviewHunk> = f.hunks.filter { it.state == null }) =
    hunks.map { ReadPart("${f.path} · line ${it.line}", f.path, it.lines) }

@Composable
private fun ReviewHunkRow(h: ReviewHunk, f: ReviewFile, act: (String) -> Unit, onRead: (Reading) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Text("Line ${h.line}", style = Type.footnote, color = av.fgMuted)
        DiffView(h.lines, langOf(f.path))
        val read = { onRead(Reading(pageName(listOf(f.path)), parts(f, listOf(h)), "Keep", act)) }
        ReviewActions(if (h.cut) READ else "Keep", "Undo", h.state, if (h.cut) read else ({ act("keep") }), {
            act("undo")
        })
    }
}

private val ReviewFile.kind get() = when {
    created -> "New file"
    large -> "Too large to show, see Changes"
    else -> "Binary file"
}

private val ReviewFile.undecided get() = if (hunks.isEmpty()) state == null else hunks.any { it.state == null }

@Composable
private fun FileActions(f: ReviewFile, act: (String) -> Unit, onRead: (Reading) -> Unit) {
    val cut = f.hunks.any { it.cut }
    ReviewActions(
        if (cut) READ else "Keep file",
        if (f.binary) null else "Undo file",
        null,
        { if (cut) onRead(Reading(pageName(listOf(f.path)), parts(f), "Keep file", act)) else act("keep") },
        { act("undo") }
    )
}

@Composable
private fun ReviewFileRow(f: ReviewFile, id: String, hub: Hub, onRead: (Reading) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Text(f.path, style = Mono, color = av.fg)
        if (f.created || f.binary) {
            Text(f.kind, style = Type.footnote, color = av.fgMuted)
        }
        if (f.undecided) {
            FileActions(f, { hub.review(id, it, f.path) }, onRead)
        } else {
            f.state?.let { Text(REVIEW_STATE[it] ?: it, style = Type.footnote, color = av.fgMuted) }
        }
        f.hunks.forEachIndexed { k, h -> ReviewHunkRow(h, f, { hub.review(id, it, f.path, k) }, onRead) }
    }
}

@Composable
fun ChangeReview(ev: ChatEvent, hub: Hub, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        if (ev.result.isNotEmpty()) {
            Text(decidedLine(ev.files, ev.back), style = Type.subheadline, color = av.fgMuted)
        } else {
            OpenReview(ev, hub)
        }
        if (ev.undoneAt != null) EarlierUndone(hub, ev)
    }
}

@Composable
private fun OpenReview(ev: ChatEvent, hub: Hub) {
    val count = ev.files.sumOf { maxOf(it.hunks.size, 1) }
    var reading by remember(ev.id) { mutableStateOf<Reading?>(null) }
    AskCard("Review ${plural(count, "change")}") {
        ev.files.forEach { f -> ReviewFileRow(f, ev.id, hub) { reading = it } }
        val act = { what: String -> hub.review(ev.id, what) }
        if (ev.files.any { f -> f.hunks.any { it.cut } }) {
            Primary(READ) {
                val name = pageName(ev.files.map { it.path })
                reading = Reading(name, ev.files.flatMap { parts(it) }, "Keep all", act)
            }
        } else {
            Primary("Keep all") { act("keep") }
        }
    }
    reading?.let { ReviewPage(it, hub) { reading = null } }
}

@Composable
private fun ReviewPage(r: Reading, hub: Hub, onClose: () -> Unit) {
    val choose = { what: String ->
        onClose()
        r.act(what)
    }
    ChangePage(
        name = r.name,
        chat = chatName(hub),
        change = Change(r, { r.parts }),
        onBack = onClose,
        yes = Answer(r.keep) { choose("keep") },
        no = Answer("Undo") { choose("undo") }
    )
}
