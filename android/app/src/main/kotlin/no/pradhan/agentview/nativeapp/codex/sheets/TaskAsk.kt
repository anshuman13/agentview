package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.ClosedByCodex
import no.pradhan.agentview.nativeapp.codex.ReplyEdit
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.ReplyWords
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.canReply
import no.pradhan.agentview.nativeapp.codex.closedByCodex
import no.pradhan.agentview.nativeapp.codex.maybeDone
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.notDonePatch
import no.pradhan.agentview.nativeapp.codex.overview.askWho
import no.pradhan.agentview.nativeapp.codex.overview.asked
import no.pradhan.agentview.nativeapp.codex.tasks.askedLine
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.longDate
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// On a task's page: who asked for it with the answer to send, and why Mordin closed it.

// Who closed it and why, or that Mordin thinks it is done, or that it now leaves the task alone, and who asked.
@Composable
internal fun Verdict(c: TaskCtx) {
    val row = c.row
    if (isClosed(row)) {
        val closed = closedByCodex(row.tags, row.text)
        val did = when {
            closed != null -> "Closed by Mordin"
            row.status == "done" -> "Done"
            else -> "Not taken"
        }
        Said("$did on ${longDate(row.statusTime, c.now)}", InPage)
        return Proof(closed)
    }
    val maybe = maybeDone(row.tags, row.text)
    if (maybe != null) {
        Row(InPage, verticalAlignment = Alignment.CenterVertically) {
            Said("This may be done already", Modifier.weight(1f))
            Button("Not done", { notDone(c) }, size = ButtonSize.Sm)
        }
        Proof(maybe)
    } else if ("keep-open" in tagList(row.tags)) {
        Said("Mordin will not close it by itself again.", InPage)
    }
    askedLine(row, c.now)?.let { Said(it, InPage) }
}

@Composable
private fun Said(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.padding(vertical = Tokens.sp2), style = Type.body, color = av.fgMuted)

private fun notDone(c: TaskCtx) {
    c.draft.save()
    c.actions.notDone(c.latest())
    c.draft.text.rewritten { notDonePatch(null, it)["text"] as String }
}

// The words a verdict stands on, with the way to where they were said.
@Composable
private fun Proof(closed: ClosedByCodex?) {
    val uri = LocalUriHandler.current
    val url = safeHref(closed?.url)
    val reason = closed?.reason.orEmpty()
    if (reason.isEmpty() && url == null) return
    val open = if (url == null) Modifier else Modifier.clickable(onClickLabel = "Open") { uri.openUri(url) }
    Panel(InPage.padding(vertical = Tokens.sp4).then(open)) {
        Text(reason.ifEmpty { "Open where it was said" }, style = Type.body, color = av.fg)
    }
}

// The answer as it is changed, and the way it goes out.
internal class Answering(val edit: ReplyEdit, private val ops: ReplyOps) {
    fun send(row: Row, actions: TaskActions) {
        edit.send(ops, row)
        if (edit.sending != null) actions.undoable("Sent to ${askWho(row)}", edit::undo)
    }
}

// Whether the page answers a question of a person.
internal fun answersIt(row: Row) = asked(row) && canReply(row)

// The answer to who asked, to change before it goes.
@Composable
internal fun Answer(c: TaskCtx) {
    val s = c.answer.edit
    val out = s.sending != null
    if (!out && !answersIt(c.row)) return
    val written = s.picked(c.row) != null
    GroupHeading(if (written && !out) "The answer Mordin wrote" else "Your answer")
    val change = if (out || s.editing || c.readOnly) {
        Modifier
    } else {
        Modifier.clickable(onClickLabel = "Change") { s.edit(s.text(c.row)) }
    }
    Panel(InPage.then(change)) {
        when {
            out -> Text(s.text(c.row), style = Type.body, color = av.fg)
            written || s.editing -> ReplyWords(s, c.row)
            else -> Text("Write your answer", style = Type.body, color = av.fgMuted)
        }
    }
}
