package no.pradhan.agentview.nativeapp.codex.autopilot

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runDiff
import no.pradhan.agentview.nativeapp.app.hub.runReview
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.DiffFiles

private const val SHOWN_FILES = 3

// A paused job run waiting for review, above the composer of its chat: the summary, its changed files, then Approve and
// a menu with Revise and Discard. Approve comes only once the changes are here and every one of them can be read.
@Composable
fun RunReview(hub: Hub, run: ChatRun) {
    val now = System.currentTimeMillis()
    val (load, reload) = rememberLoad(run.id) { hub.runDiff(run.id) }
    val diff = load.data
    var all by rememberSaveable(run.id) { mutableStateOf(false) }
    var openFile by rememberSaveable(run.id) { mutableStateOf<String?>(null) }
    val menu = remember { mutableStateOf(false) }
    var revising by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf<String?>(null) }
    var approving by remember { mutableStateOf(false) }
    SectionHeader(run.title.ifBlank { UNTITLED })
    Group {
        ListRow(
            run.rounds.lastOrNull()?.line?.ifEmpty { null } ?: run.title,
            reviewMeta(run, diff, now),
            state = { Badge("Needs you", BadgeTone.Waiting) },
            onLongClick = if (hub.readOnly) null else ({ menu.value = true }),
        )
        Hairline()
        when {
            diff != null -> {
                val files = remember(diff) { filesToRead(diff) }
                val hidden = remember(diff) { diff.hidden.toSet() }
                DiffFiles(if (all) files else files.take(SHOWN_FILES), diff.diff, openFile, hidden) { openFile = it }
                if (!all && diff.files.size > SHOWN_FILES) {
                    MoreRow("Show ${diff.files.size - SHOWN_FILES} more", { all = true }, start = Tokens.listPad)
                }
            }
            load.error.isNotEmpty() -> ListRow(
                "Could not load the diff",
                stateSlot = false,
                trailing = { Button("Retry", reload, size = ButtonSize.Sm) }
            )
            else -> ListRow("Loading the diff", stateSlot = false)
        }
        if (!hub.readOnly) {
            Hairline()
            val unread = diff?.let(::unreadable)
            ListRow(
                unread ?: "Commit, push and open a PR",
                if (unread != null) "So it can\u2019t be approved here" else null,
                stateSlot = false,
                trailing = {
                    if (unread == null) {
                        Button(
                            if (approving) "Approving…" else "Approve",
                            { asking = "approve" },
                            variant = ButtonVariant.Filled,
                            size = ButtonSize.Sm,
                            enabled = diff != null && !approving
                        )
                    }
                    MoreButton(expanded = menu) { dismiss ->
                        MenuItem("Revise…", "comment", {
                            dismiss()
                            revising = true
                        })
                        MenuSeparator()
                        MenuItem("Discard", "trash", {
                            dismiss()
                            asking = "discard"
                        }, danger = true)
                    }
                },
            )
        }
    }
    when (asking) {
        "approve" -> ConfirmDialog(
            "Push ${run.branch} and open a PR?",
            "Nothing is merged.",
            "Approve",
            {
                approving = true
                hub.track(
                    "action:approveRun"
                )
                hub.runReview("approve", run.id, "Could not open the PR") { approving = false }
            },
            danger = false,
        ) { asking = null }
        "discard" -> ConfirmDialog(
            "Discard this run?",
            "The worktree and its branch are deleted.",
            "Discard",
            { hub.runReview("discard", run.id, "Could not discard the run") },
        ) { asking = null }
    }
    if (revising) {
        ReviseSheet(
            { note, done ->
                hub.runReview(
                    "revise",
                    run.id,
                    "Could not send the note",
                    buildJsonObject { put("text", note) }.toString(),
                    done
                )
            }
        ) { revising = false }
    }
}

@Composable
private fun ReviseSheet(send: (String, (Boolean) -> Unit) -> Unit, onDismiss: () -> Unit) {
    var note by remember { mutableStateOf("") }
    var failed by remember { mutableStateOf(false) }
    Sheet(onDismiss, "Revise") {
        TextField(note, {
            note = it
            failed = false
        }, placeholder = "What should change?", minLines = 4)
        if (failed) {
            Text(
                "Could not send the note. Your note is still here.",
                Modifier.padding(top = Tokens.sp4),
                style = Type.meta,
                color = av.err
            )
        }
        Button(
            "Send",
            { send(note.trim()) { ok -> if (ok) onDismiss() else failed = true } },
            Modifier.padding(top = Tokens.sp6, bottom = Tokens.sp4),
            variant = ButtonVariant.Filled,
            size = ButtonSize.Sm,
            enabled = note.isNotBlank()
        )
    }
}
