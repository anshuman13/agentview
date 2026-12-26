package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.chatSessionOf
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.parseWhen
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.rememberHeld
import no.pradhan.agentview.nativeapp.codex.rememberReply
import no.pradhan.agentview.nativeapp.codex.stripWhen
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.parseRepeat
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.withRule
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.PageSheet
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.ToastState
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The task's page over the list it came from. The title and the text are typed locally and saved when it closes
// (HeldText.kt); what it shows is in TaskPage.kt.
@Composable
fun EditorSheet(
    hub: Hub,
    row: Row,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    from: Row?,
    onMeeting: (Row) -> Unit,
    onGive: (Row) -> Unit,
    onOpenChat: (String) -> Unit,
    snack: ToastState,
    onDismiss: () -> Unit
) {
    val draft = TaskDraft(rememberHeld(hub, row, "title"), rememberHeld(hub, row, "text"))
    val latest = { hub.codex.current(row) }
    val close = {
        draft.save()
        if (draft.clash) actions.say("Not saved, changed elsewhere. Your text is kept in the task.")
        onDismiss()
    }
    val answer = Answering(rememberReply(hub, row), replies)
    val task = TaskCtx(row, latest, draft, answer, now, hub.readOnly, actions)
    val moves = TaskMoves(
        onClose = close,
        onGive = {
            close()
            onGive(latest())
        },
        meeting = from?.let(::meetingTitle),
        onSource = rememberSource(row, from, close, onMeeting, onOpenChat)
    )
    PageSheet(close) { TaskPage(task, moves, snack) }
}

internal class TaskDraft(val title: HeldField, val text: HeldField) {
    val clash get() = title.clash || text.clash

    fun save() {
        title.save()
        text.save()
    }
}

// What From opens: the meeting, the chat or the message the task came from; null when there is nothing to open.
@Composable
private fun rememberSource(
    row: Row,
    from: Row?,
    close: () -> Unit,
    onMeeting: (Row) -> Unit,
    onOpenChat: (String) -> Unit
): (() -> Unit)? {
    val uri = LocalUriHandler.current
    val chat = chatSessionOf(row.sourceUrl)
    val href = safeHref(row.sourceUrl)
    return when {
        from != null -> {
            {
                close()
                onMeeting(from)
            }
        }
        chat != null -> {
            { onOpenChat(chat) }
        }
        href != null -> {
            { uri.openUri(href) }
        }
        else -> null
    }
}

// The day of the page it was opened from, unless another one was typed.
private fun Capture.onDay(day: Long?) = if (at == null && title.isNotEmpty()) Capture(title, day, repeat) else this

// Quick capture: "call the bank tomorrow 9" becomes a task due tomorrow 09:00; the sheet stays open to add more.
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AddSheet(
    hub: Hub,
    profile: String?,
    now: Long,
    day: Long?,
    onDismiss: () -> Unit,
    onAdded: (String) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }
    var pick by remember { mutableStateOf<DuePick?>(null) }
    val due = pick?.at
    val picked = pick != null
    var target by remember { mutableStateOf(profile ?: hub.codexProfile) }
    var pickDue by remember { mutableStateOf(false) }
    var added by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val parsed = remember(title, picked, due) {
        parseCapture(title, if (picked) due else null, picked, now).onDay(day.takeIf { !picked })
    }
    val add = {
        val c = parsed
        if (c.title.isNotEmpty()) {
            val rule = pick?.cadence?.takeIf { it != "never" && it != "custom" }?.let { cadenceLine(it, c.at, now) }
            if (hub.codex.capture(c.text(notes.trim(), rule), "open", target, c.at) != null) {
                if (profile == null) hub.codexProfile = target
                val line = c.line(now)
                onAdded(line)
                added = line
                title = ""
                notes = ""
                pick = null
            }
        }
    }
    Sheet(onDismiss, "New task") {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            TextField(
                title,
                { title = it },
                Modifier.focusRequester(focus),
                placeholder = "What would you like to do?",
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { add() })
            )
            TextField(notes, { notes = it }, placeholder = "Description", minLines = 2)
            val hint = parsed.hint(now)
            if (hint.isNotEmpty()) {
                Text(hint, style = Type.subheadline, color = av.fgMuted)
            } else {
                added?.let { Text("Added: $it", style = Type.subheadline, color = av.fgMuted) }
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
            ) {
                val p = pick
                Chip(
                    if (p == null) {
                        "Date"
                    } else {
                        listOfNotNull(
                            if (p.at == null) "Today" else dueLabel(p.at, now),
                            repeatLabel(p.cadence).takeIf { p.cadence != "never" }
                        ).joinToString(" · ")
                    },
                    { pickDue = true },
                    icon = "calendar",
                    on = picked,
                    quiet = !picked
                )
                if (profile == null) {
                    Chip(
                        profileLabel(target),
                        { target = if (target == WORK) PERSONAL else WORK },
                        tone = if (target == WORK) ChipTone.Work else ChipTone.Personal
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                Button(
                    "Add task",
                    { add() },
                    variant = ButtonVariant.Filled,
                    icon = "send",
                    enabled = parsed.title.isNotEmpty()
                )
            }
        }
    }
    if (pickDue) {
        DateSheet(
            pick ?: DuePick(null),
            now,
            { pick = it },
            { pickDue = false }
        )
    }
}

class Capture(val title: String, val at: Long?, val repeat: String?) {
    // The text a new task is saved with; a rule in the title wins over a picked one.
    fun text(notes: String = "", rule: String? = null): String {
        val body = (repeat ?: rule)?.let { withRule(notes, it) } ?: notes
        return if (body.isNotEmpty()) "$title\n$body" else title
    }

    fun line(now: Long) = title + (at?.let { " · ${whenText(it, now)}" } ?: "")

    fun hint(now: Long) = listOfNotNull(
        at?.let { "Due ${whenText(it, now)}" },
        repeat?.substringAfter("Repeats: ")
    ).joinToString(" · ")
}

// How the add sheet reads a typed task: a picked date wins, else a "every monday 9"
// rule, else a time in the text.
fun parseCapture(typed: String, pickedAt: Long?, picked: Boolean, now: Long): Capture {
    val t = typed.trim()
    val rep = if (picked) null else parseRepeat(t, now)
    val w = if (picked || rep != null) null else parseWhen(t, now)
    val at = if (picked) pickedAt else rep?.at ?: w?.at
    val name = if (rep != null) rep.title else stripWhen(t, w)
    return Capture(name.ifEmpty { t }, at, rep?.text)
}
