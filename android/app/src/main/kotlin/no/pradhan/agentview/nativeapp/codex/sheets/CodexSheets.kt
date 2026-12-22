package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.linkTitle
import no.pradhan.agentview.nativeapp.app.hub.parseTask
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.codex.CheckCircle
import no.pradhan.agentview.nativeapp.codex.ClosedMeta
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskPart
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.addCheck
import no.pradhan.agentview.nativeapp.codex.canMarkNotDone
import no.pradhan.agentview.nativeapp.codex.chatSessionOf
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.closedMeta
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.notDonePatch
import no.pradhan.agentview.nativeapp.codex.otherProfile
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.codex.parseWhen
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.rememberHeld
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.codex.stripWhen
import no.pradhan.agentview.nativeapp.codex.taskChatPrompt
import no.pradhan.agentview.nativeapp.codex.taskParts
import no.pradhan.agentview.nativeapp.codex.tasks.LINK_LIMIT
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.linkDomain
import no.pradhan.agentview.nativeapp.codex.tasks.linkPath
import no.pradhan.agentview.nativeapp.codex.tasks.linksIn
import no.pradhan.agentview.nativeapp.codex.tasks.moveRule
import no.pradhan.agentview.nativeapp.codex.tasks.parseRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.codex.tidyInput
import no.pradhan.agentview.nativeapp.codex.toggleCheck
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.withRule
import no.pradhan.agentview.nativeapp.sessions.segmentOf
import no.pradhan.agentview.nativeapp.ui.ApprovalCard
import no.pradhan.agentview.nativeapp.ui.ApprovalFact
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import kotlin.coroutines.cancellation.CancellationException

private const val TITLE_DELAY_MS = 500L

// The task sheet: title and notes are edited locally and saved on close (HeldText.kt); the field sections are in
// EditorFields.kt.
@Composable
fun EditorSheet(
    hub: Hub,
    row: Row,
    items: List<Row>,
    meetings: List<Row>,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    from: Row?,
    onMeeting: (Row) -> Unit,
    onAsk: (Row) -> Unit,
    onChat: ((String?) -> String) -> Unit,
    onOpenChat: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val draft = TaskDraft(rememberHeld(hub, row, "title"), rememberHeld(hub, row, "text"))
    val text = draft.text
    var pickDue by remember { mutableStateOf(false) }
    val latest = { hub.codex.current(row) }
    val commit = draft::save
    val close = {
        commit()
        if (draft.title.clash || text.clash) actions.say("Not saved, changed elsewhere. Your text is kept in the task.")
        onDismiss()
    }
    val ctx = EditorCtx(hub, row, latest, draft, actions, commit, onDismiss)
    val data = EditorData(items, meetings, now, replies)
    val links = EditorLinks(from, onMeeting, onAsk, onChat, onOpenChat)
    Sheet(
        onDismiss = close,
        title = "Task",
        action = { IconBtn("close", "Close", close) }
    ) {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            for (part in taskParts(row, text.typed, hub.readOnly)) key(part) {
                EditorPart(part, ctx, data, links) { pickDue = true }
            }
        }
    }
    if (pickDue) {
        DateSheet(DuePick(row.at), now, cadence = false, { p ->
            val at = p?.at
            if (at != row.at) {
                commit()
                val r = latest()
                actions.due(r, at, moveRule(r.text, row.at, at, now))
                text.rewritten { moveRule(it, row.at, at, now) ?: it }
            }
        }, { pickDue = false })
    }
}

private class TaskDraft(val title: HeldField, val text: HeldField) {
    fun save() {
        title.save()
        text.save()
    }

    fun tidied(input: Row, now: Row, newTitle: String, newText: String) {
        check(input.title == now.title && input.text == now.text) { "the task changed meanwhile" }
        title.type(newTitle)
        text.type(newText)
    }
}

private class EditorCtx(
    val hub: Hub,
    val row: Row,
    val latest: () -> Row,
    val draft: TaskDraft,
    val actions: TaskActions,
    val commit: () -> Unit,
    val onDismiss: () -> Unit
)

private class EditorData(val items: List<Row>, val meetings: List<Row>, val now: Long, val replies: ReplyOps)

private class EditorLinks(
    val from: Row?,
    val onMeeting: (Row) -> Unit,
    val onAsk: (Row) -> Unit,
    val onChat: ((String?) -> String) -> Unit,
    val onOpenChat: (String) -> Unit
)

@Composable
private fun EditorPart(part: TaskPart, c: EditorCtx, d: EditorData, links: EditorLinks, onPickDue: () -> Unit) {
    val row = c.row
    val text = c.draft.text.typed
    val onText = c.draft.text::type
    when (part) {
        TaskPart.Text -> TaskText(c.draft.title, c.draft.text)
        TaskPart.Closed -> closedMeta(row)?.let { ClosedRow(it) }
        TaskPart.Checklist -> Checklist(text, onText)
        TaskPart.Reply -> TaskReply(row, c.actions, d.replies)
        TaskPart.Due -> DueField(row, d.now, c.hub.readOnly, c.actions, onPickDue)
        TaskPart.Buttons -> EditorButtons(c, links)
        TaskPart.Snooze -> SnoozeField(row, d.meetings, d.now, c.actions)
        TaskPart.Repeat -> RepeatField(row, text, d.now, onText)
        TaskPart.Subtask -> SubtaskField(text, onText)
        TaskPart.Links -> NoteLinks(c.hub, text)
        TaskPart.Related -> RelatedSection(d.items, d.meetings, row, d.now) { r ->
            c.commit()
            c.onDismiss()
            links.onMeeting(r)
        }
    }
}

private const val TEXT_LINES = 8

// The title and the notes as one block. Long notes show their first lines until they are tapped, so the reply and the
// buttons stay in reach.
@Composable
private fun TaskText(title: HeldField, text: HeldField) {
    var typing by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        TextField(title.typed, title::type, placeholder = "Title", style = Type.headline)
        ChangedElsewhere(title)
        TextField(
            text.typed,
            text::type,
            Modifier.onFocusChanged { typing = it.hasFocus },
            placeholder = "Notes",
            maxLines = if (typing) Int.MAX_VALUE else TEXT_LINES
        )
        ChangedElsewhere(text)
    }
}

@Composable
private fun ClosedRow(c: ClosedMeta) {
    val uri = LocalUriHandler.current
    Group {
        ListRow(
            c.text,
            trailing = c.url?.let { u -> { IconBtn("link-external", "Evidence", { uri.openUri(u) }) } }
        )
    }
}

// The buttons you act with by status, the rest in the More menu.
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EditorButtons(c: EditorCtx, links: EditorLinks) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        StatusButtons(c.row, c.latest, c.draft.text, c.actions, c.commit, c.onDismiss)
        SourceButton(c.row, c.commit, links.onOpenChat)
        links.from?.let { from ->
            Button("Open meeting", {
                c.commit()
                c.onDismiss()
                links.onMeeting(from)
            }, icon = "record")
        }
        Button("Ask the agent", {
            c.commit()
            links.onAsk(c.latest())
            c.onDismiss()
        })
        EditorMenu(c, links.onChat)
    }
}

@Composable
private fun EditorMenu(c: EditorCtx, onChat: ((String?) -> String) -> Unit) {
    val copyText = rememberCopyText()
    val row = c.row
    val other = otherProfile(row.profile)
    // Held here, not in the menu, so it runs on after the menu closes.
    val tidy = rememberTidy(c)
    MoreButton { close ->
        MenuItem("Start a chat…", "comment", {
            close()
            c.commit()
            onChat { repo ->
                val mine = repo != null && segmentOf(repo) == row.profile
                taskChatPrompt(row.id, row.status, c.draft.title.typed, c.draft.text.typed, row.sourceUrl, mine)
            }
            c.onDismiss()
        })
        if (row.status == "open" && !c.hub.readOnly) {
            MenuItem(if (tidy == null) "Tidying…" else "Tidy", "wand", {
                close()
                tidy?.invoke()
            }, enabled = tidy != null)
        }
        row.draft?.takeIf { it.isNotBlank() }?.let { d ->
            MenuItem("Copy draft", "copy", {
                close()
                copyText(d, "Draft")
            })
        }
        MenuItem("Move to ${profileLabel(other)}", "arrow-swap", {
            close()
            c.commit()
            c.actions.move(row, other)
        })
        if (row.status == "open" && isAsk(row)) {
            MenuItem("Not mine", "circle-slash", {
                close()
                c.commit()
                c.actions.dismiss(row, NOT_MINE)
                c.onDismiss()
            })
        }
        MenuItem("Delete", "trash", {
            close()
            c.actions.delete(row)
            c.onDismiss()
        }, danger = true)
    }
}

@Composable
private fun StatusButtons(
    row: Row,
    latest: () -> Row,
    text: HeldField,
    actions: TaskActions,
    commit: () -> Unit,
    onDismiss: () -> Unit
) {
    if (row.status == "done") {
        Button("Not done", { actions.reopen(row) })
    } else if (row.status == "dismissed") {
        Button("Restore", { actions.restore(row) }, icon = "discard")
    } else if (row.status == "open") {
        Button(
            "Done",
            {
                commit()
                actions.done(row)
                onDismiss()
            },
            variant = ButtonVariant.Filled
        )
    }
    if (row.status == "suggested") {
        Button("Mine", {
            commit()
            actions.accept(row)
            onDismiss()
        }, variant = ButtonVariant.Filled)
        Button("Not mine", {
            commit()
            actions.dismiss(row, NOT_MINE)
            onDismiss()
        })
    }
    if (canMarkNotDone(
            row
        )
    ) {
        Button(
            "Not done",
            {
                commit()
                actions.notDone(latest())
                text.rewritten { notDonePatch(null, it)["text"] as String }
            },
            icon = "discard"
        )
    }
    if (row.status == "note") {
        Button("Make task", {
            commit()
            actions.toTask(row)
            onDismiss()
        }, icon = "add")
    }
}

@Composable
private fun SourceButton(row: Row, commit: () -> Unit, onOpenChat: (String) -> Unit) {
    val uri = LocalUriHandler.current
    val chat = chatSessionOf(row.sourceUrl)
    if (chat != null) {
        sourceLink(row).let { s ->
            Button(s.label, {
                commit()
                onOpenChat(chat)
            }, icon = s.icon)
        }
    } else {
        safeHref(
            row.sourceUrl
        )?.let { href -> sourceLink(row).let { s -> Button(s.label, { uri.openUri(href) }, icon = s.icon) } }
    }
}

// Tidy rewrites the sheet's title and notes from the hub's parse; null while it runs.
@Composable
private fun rememberTidy(c: EditorCtx): (() -> Unit)? {
    var tidying by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    if (tidying) return null
    return {
        tidying = true
        scope.launch {
            try {
                val before = c.latest()
                val p = c.hub.parseTask(tidyInput(c.draft.title.typed, c.draft.text.typed), c.row.profile)
                c.draft.tidied(before, c.latest(), p.title, p.details ?: "")
                if (p.at != null && c.latest().at == null) c.actions.edit(c.latest(), mapOf("at" to p.at))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                c.actions.say("Not tidied: ${e.message}")
            } finally {
                tidying = false
            }
        }
    }
}

// The http(s) links in the notes as typed: the page title, else the domain; a tap opens
// the browser.
@Composable
private fun NoteLinks(hub: Hub, text: String) {
    val urls = remember(text) { linksIn(text, Int.MAX_VALUE) }
    var all by remember { mutableStateOf(false) }
    if (urls.isEmpty()) return
    val uri = LocalUriHandler.current
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        FieldLabel("Links")
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.groupCard)) {
            (if (all) urls else urls.take(LINK_LIMIT)).forEachIndexed { i, u ->
                key(u) {
                    if (i > 0) Hairline()
                    val title by produceState<String?>(null, u) {
                        delay(TITLE_DELAY_MS)
                        value = hub.linkTitle(u)
                    }
                    ListRow(
                        title ?: linkDomain(u),
                        if (title != null) linkDomain(u) else linkPath(u).ifEmpty { null },
                        trailing = { AvIcon("link-external", tint = av.fgMuted) },
                        onClick = { uri.openUri(u) }
                    )
                }
            }
        }
        if (!all && urls.size > LINK_LIMIT) {
            ShowAll(urls.size, { all = true }, start = 0.dp)
        }
    }
}

@Composable
private fun Checklist(text: String, onText: (String) -> Unit) {
    val checks = remember(text) { checkItems(text) }
    Column {
        SectionHeader("Checklist", "${checks.count { it.done }} of ${checks.size}")
        Group {
            checks.forEachIndexed { i, c ->
                if (i > 0) Hairline()
                ListRow(
                    c.label,
                    leading = { CheckCircle(c.done, "Tick ${c.label}") { onText(toggleCheck(text, i)) } },
                    strike = c.done
                )
            }
        }
    }
}

@Composable
private fun SubtaskField(text: String, onText: (String) -> Unit) {
    var label by remember { mutableStateOf("") }
    TextField(
        label,
        { label = it },
        placeholder = "Add subtask",
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = {
            onText(addCheck(text, label))
            label = ""
        })
    )
}

// Quick capture: "call the bank tomorrow 9" becomes a task due tomorrow 09:00; the sheet stays open to add more.
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AddSheet(
    hub: Hub,
    profile: String?,
    now: Long,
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
    val parsed = remember(title, picked, due) { parseCapture(title, if (picked) due else null, picked, now) }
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
            cadence = true,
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

// web TaskDraft Draft: the reply of a Slack ask as an ApprovalCard; up to 3 suggestions picked by Tabs, Send posts the
// text as shown, Not now skips the ask. A needs-you ask's draft is a holding note and Send is quiet.
@Composable
private fun TaskReply(row: Row, actions: TaskActions, replies: ReplyOps) {
    val list = replyDrafts(row)
    if (list.isEmpty()) return
    var pick by remember(row.key) { mutableStateOf(0) }
    var busy by remember(row.key) { mutableStateOf(false) }
    var error by remember(row.key) { mutableStateOf("") }
    val chosen = list.getOrElse(pick) { list[0] }
    val mine = "needs-you" in tagList(row.tags)
    ApprovalCard(
        title = when {
            mine -> "Needs your decision · holding note"
            list.size > 1 -> "Suggestions"
            else -> "Reply in Slack"
        },
        text = chosen.draft,
        act = if (mine) "Send note" else "Send",
        onAct = { t ->
            busy = true
            error = ""
            replies.send(row, t, t.trim() != row.draft.orEmpty()) { ok, failure ->
                busy = false
                if (!ok) error = failure ?: ""
            }
        },
        facts = row.people?.let { listOf(ApprovalFact("To", it)) }.orEmpty(),
        onNotNow = {
            busy = true
            replies.skip(row) { busy = false }
        },
        onEdit = { t -> actions.edit(row, mapOf("draft" to t.trim().ifEmpty { null })) },
        busy = busy,
        error = error,
        quiet = mine,
        extra = if (list.size > 1) {
            {
                Tabs(list.mapIndexed { i, s -> TabItem("$i", s.label) }, "$pick", { pick = it.toInt() })
            }
        } else {
            null
        }
    )
}
