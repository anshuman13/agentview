package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.fixFinding
import no.pradhan.agentview.nativeapp.app.hub.leaveFinding
import no.pradhan.agentview.nativeapp.app.hub.reviewFindings
import no.pradhan.agentview.nativeapp.chat.allwork.Missing
import no.pradhan.agentview.nativeapp.chat.findings.NOT_LOADED
import no.pradhan.agentview.nativeapp.chat.findings.noFindings
import no.pradhan.agentview.nativeapp.chat.findings.openFindings
import no.pradhan.agentview.nativeapp.chat.findings.weightWord
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select

private const val FEW = 3

// What is known of the review of a target: its findings, and whether they could not be read just now.
class ReadFindings(val review: ReviewFindings?, val failed: Boolean, val loading: Boolean, val retry: () -> Unit)

@Composable
fun rememberFindings(hub: Hub, target: String): ReadFindings {
    val cwd by hub.store.state.select { it.session?.cwd.orEmpty() }
    val all by hub.findings.collectAsStateWithLifecycle()
    val (load, retry) = rememberLoad(target, cwd) { hub.setFindings(cwd, target, hub.reviewFindings(target)) }
    return ReadFindings(all[cwd to target], load.error.isNotEmpty(), load.busy, retry)
}

// The first findings of /code-review, most serious first; a row opens the whole finding, and the last row a page with
// all of them. Nothing shows for code that was never reviewed.
@Composable
fun Findings(hub: Hub, target: String, onOpen: ((Finding) -> Unit)? = null) {
    val read = rememberFindings(hub, target)
    if (read.review != null || read.failed) SectionHeader("Findings")
    when {
        read.review != null -> {
            if (read.failed) MoreRow("Not updated, try again", read.retry, start = Tokens.listPad)
            FindingList(hub, read.review, onOpen)
        }
        read.failed -> Missing(NOT_LOADED, read.retry)
    }
}

@Composable
private fun FindingList(hub: Hub, review: ReviewFindings, onOpen: ((Finding) -> Unit)?) {
    val chat = hub.pageChat
    var shown by remember(review.repo, review.target) { mutableStateOf<Finding?>(null) }
    val open = review.findings
    if (open.isEmpty()) return HintLine(noFindings(review.done))
    val fix = { f: Finding? -> hub.fixFinding(chat, review, f) { ok -> if (ok) hub.showChat(chat) } }
        .takeIf { !hub.readOnly }
    open.take(FEW).forEach { f ->
        val swipes = fix?.let {
            listOf(
                SwipeAction("Fix", "sparkle") { fix(f) },
                SwipeAction("Leave", "close") { hub.leaveFinding(chat, review, f) }
            )
        }.orEmpty()
        key(findingKey(f)) { FindingRow(f, swipes) { shown = f } }
    }
    if (open.size > FEW) {
        MoreRow("All findings", { hub.openFindings(chat, review.target, all = true) }, start = Tokens.listPad)
    }
    if (open.size > 1 && fix != null) {
        Button(
            "Fix all ${open.size}",
            { fix(null) },
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
        )
    }
    shown?.let { f -> FindingSheet(f, { shown = null }, fix?.let { { it(f) } }, onOpen?.let { { it(f) } }) }
}

// A finding with its file and weight. A swipe right is the first of `swipes` when there are two.
@Composable
internal fun FindingRow(f: Finding, swipes: List<SwipeAction>, onClick: () -> Unit) = ItemRow(
    f.summary,
    onClick,
    RowLead.None,
    line = "${f.file.substringAfterLast('/')} \u00b7 ${weightWord(f)}",
    start = swipes.firstOrNull().takeIf { swipes.size > 1 },
    end = swipes.lastOrNull(),
    menu = if (swipes.isEmpty()) {
        null
    } else {
        { close ->
            swipes.forEach { s ->
                MenuItem(s.label, s.icon.orEmpty(), {
                    close()
                    s.onSwipe()
                })
            }
        }
    }
)

@Composable
private fun FindingSheet(f: Finding, onDismiss: () -> Unit, onFix: (() -> Unit)?, onOpen: (() -> Unit)?) =
    Sheet(onDismiss, "Finding", padded = false, full = false) {
        val edge = Modifier.padding(horizontal = Tokens.listPad)
        Text(f.summary, edge, style = Type.body, color = palette.fg)
        f.failure?.takeIf { it.isNotBlank() }?.let {
            Text(it, edge.padding(top = Tokens.sp4), style = Type.subheadline, color = palette.fgMuted)
        }
        Text("${f.file}:${f.line}", edge.padding(top = Tokens.sp4), style = Type.subheadline, color = palette.fgMuted)
        ButtonRow(Modifier.padding(top = Tokens.sp8)) {
            if (onOpen != null) {
                Button("Open file", {
                    onDismiss()
                    onOpen()
                }, Modifier.weight(1f), fill = true)
            }
            if (onFix != null) {
                Button("Fix", {
                    onDismiss()
                    onFix()
                }, Modifier.weight(1f), variant = ButtonVariant.Filled, fill = true)
            }
        }
    }
