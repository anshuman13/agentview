package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.codex.CheckCircle
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.sessions.rowAge
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.RowState
import no.pradhan.agentview.nativeapp.ui.StateIcon
import no.pradhan.agentview.nativeapp.ui.SwipeLabel
import no.pradhan.agentview.nativeapp.ui.SwipeRow
import no.pradhan.agentview.nativeapp.ui.SwipeSide
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rowFill

@Composable
internal fun WaitingChatRow(c: LiveChat, now: Long, onOpen: () -> Unit) = ListRow(
    c.title.ifBlank { UNTITLED },
    listOf(chatWaitText(c), folderName(c.cwd), rowAge(c.lastActive, now)).filter { it.isNotEmpty() }
        .joinToString(" · "),
    leading = { StateIcon(RowState.Needs) },
    clamp = ROW_TITLE_LINES,
    dense = true,
    onClick = onOpen
)

// An ask: the circle or a swipe right is Done, a swipe left Not mine; Reply sits on the row and all are in its menu.
@Composable
internal fun AskRow(r: Row, now: Long, actions: TaskActions, onOpen: () -> Unit) {
    val uri = LocalUriHandler.current
    val reply = { replyLink(r)?.let { uri.openUri(it) } ?: onOpen() }
    val notMine = { actions.dismiss(r, NOT_MINE) }
    val done = { actions.done(r) }
    SwipeRow(
        onStart = done,
        onEnd = notMine,
        background = { side ->
            when (side) {
                SwipeSide.Start -> SwipeLabel(av.okContainer, "check", "Done", av.onOkContainer, start = true)
                SwipeSide.End -> SwipeLabel(av.accentSoft, "circle-slash", "Not mine", av.onSecondaryContainer)
                SwipeSide.None -> SwipeLabel(rowFill())
            }
        }
    ) {
        Box(Modifier.background(rowFill())) {
            ListRow(
                shownTitle(r),
                askMeta(r, now),
                leading = {
                    CheckCircle(false, "Done: ${shownTitle(r)}", if (r.profile == WORK) av.work else av.personal, done)
                },
                clamp = ROW_TITLE_LINES,
                dense = true,
                trailing = { IconBtn("reply", "Reply", reply) },
                menu = { close ->
                    MenuItem("Reply", "reply", {
                        close()
                        reply()
                    })
                    MenuItem("Done", "check", {
                        close()
                        done()
                    })
                    MenuItem("Not mine", "circle-slash", {
                        close()
                        notMine()
                    })
                    MenuItem("Snooze", "clock", {
                        close()
                        actions.snoozeLater(r)
                    })
                    safeHref(r.sourceUrl)?.let { href ->
                        MenuItem("Open in ${sourceLink(r).label}", "link-external", {
                            close()
                            uri.openUri(href)
                        })
                    }
                },
                onClick = onOpen
            )
        }
    }
}

@Composable
private fun askMeta(r: Row, now: Long) = buildAnnotatedString {
    withStyle(SpanStyle(color = av.fg)) { append(askPerson(r)) }
    listOf(askPlace(r), rowAge(r.madeAt, now)).filter { it.isNotEmpty() }.forEach { append(" · $it") }
}

// The muted "N more in Tasks" line under a cut section.
@Composable
internal fun MoreLine(text: String, onClick: () -> Unit) = Box(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(onClick = onClick)
        .padding(horizontal = Tokens.listPad),
    contentAlignment = Alignment.CenterStart
) { Text(text, style = Type.footnote, color = av.fgMuted) }
