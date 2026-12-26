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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.leaveFinding
import no.pradhan.agentview.nativeapp.app.hub.reviewFindings
import no.pradhan.agentview.nativeapp.chat.allwork.Missing
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.Hint
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.stateLine

// Findings: what /code-review reported, most severe first; a row opens the whole finding. Nothing shows for code that
// was never reviewed.
@Composable
fun Findings(hub: Hub, target: String, onOpen: ((Finding) -> Unit)? = null) {
    val cwd by hub.store.state.select { it.session?.cwd.orEmpty() }
    val all by hub.findings.collectAsStateWithLifecycle()
    val (load, retry) = rememberLoad(target, cwd) { hub.setFindings(cwd, target, hub.reviewFindings(target)) }
    val review = all[cwd to target]
    val failed = load.error.isNotEmpty()
    if (review != null || failed) GroupHeading("Findings")
    when {
        review != null -> {
            if (failed) MoreRow("Not updated, try again", retry, start = Tokens.listPad)
            FindingList(hub, cwd, review, onOpen)
        }
        failed -> Missing("The findings could not be loaded.", retry)
    }
}

@Composable
private fun FindingList(hub: Hub, cwd: String, review: ReviewFindings, onOpen: ((Finding) -> Unit)?) {
    val target = review.target
    var shown by remember(target, cwd) { mutableStateOf<Finding?>(null) }
    val fix = { f: Finding -> hub.askChat(findingFixPrompt(f)) }.takeIf { !hub.readOnly }
    if (review.findings.isEmpty()) {
        return Hint(if (review.left > 0) "You left every finding" else "The review found nothing")
    }
    review.findings.forEach { f ->
        val swipes = fix?.let {
            listOf(
                RowSwipe("Fix", "sparkle") { fix(f) },
                RowSwipe("Leave", "close") { hub.leaveFinding(cwd, target, f) }
            )
        }.orEmpty()
        key(findingKey(f)) { FindingRow(f, swipes) { shown = f } }
    }
    if (review.findings.size > 1 && fix != null) {
        Button(
            "Fix all ${review.findings.size}",
            { hub.askChat(findingsFixPrompt(review.findings)) },
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
        )
    }
    shown?.let { f -> FindingSheet(f, { shown = null }, fix?.let { { it(f) } }, onOpen?.let { { it(f) } }) }
}

@Composable
private fun FindingRow(f: Finding, swipes: List<RowSwipe>, onClick: () -> Unit) {
    val place = "${f.file.substringAfterLast('/')}:${f.line}"
    ItemRow(
        f.summary,
        onClick,
        RowLead.None,
        line = if (f.verdict == "CONFIRMED") stateLine("Confirmed", av.err, place) else place,
        start = swipes.firstOrNull(),
        end = swipes.lastOrNull(),
        menu = if (swipes.isEmpty()) {
            null
        } else {
            { close ->
                swipes.forEach { s ->
                    MenuItem(s.label, s.icon, {
                        close()
                        s.run()
                    })
                }
            }
        }
    )
}

@Composable
private fun FindingSheet(f: Finding, onDismiss: () -> Unit, onFix: (() -> Unit)?, onOpen: (() -> Unit)?) =
    Sheet(onDismiss, "Finding", padded = false, full = false) {
        val edge = Modifier.padding(horizontal = Tokens.listPad)
        Text(f.summary, edge, style = Type.body, color = av.fg)
        f.failure?.takeIf { it.isNotBlank() }?.let {
            Text(it, edge.padding(top = Tokens.sp4), style = Type.subheadline, color = av.fgMuted)
        }
        Text("${f.file}:${f.line}", edge.padding(top = Tokens.sp4), style = Type.subheadline, color = av.fgMuted)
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
