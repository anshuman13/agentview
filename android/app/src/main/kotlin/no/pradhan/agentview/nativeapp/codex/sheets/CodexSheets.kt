package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.hideNeed
import no.pradhan.agentview.nativeapp.app.hub.linkTitle
import no.pradhan.agentview.nativeapp.app.hub.parseTask
import no.pradhan.agentview.nativeapp.app.hub.restoreNeed
import no.pradhan.agentview.nativeapp.codex.CheckCircle
import no.pradhan.agentview.nativeapp.codex.Ignored
import no.pradhan.agentview.nativeapp.codex.NOTED
import no.pradhan.agentview.nativeapp.codex.NOTE_FAILED
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.ReplySection
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.STALE_DAYS
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.addCheck
import no.pradhan.agentview.nativeapp.codex.canMarkNotDone
import no.pradhan.agentview.nativeapp.codex.chatName
import no.pradhan.agentview.nativeapp.codex.chatSessionOf
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.closedMeta
import no.pradhan.agentview.nativeapp.codex.draftChanged
import no.pradhan.agentview.nativeapp.codex.draftPatch
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.editorPatch
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.canRunNow
import no.pradhan.agentview.nativeapp.codex.jobs.runJobNow
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.followUpText
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.moved
import no.pradhan.agentview.nativeapp.codex.needsMine
import no.pradhan.agentview.nativeapp.codex.notDonePatch
import no.pradhan.agentview.nativeapp.codex.otherProfile
import no.pradhan.agentview.nativeapp.codex.overview.NEEDS_CAP
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.estimateMinutes
import no.pradhan.agentview.nativeapp.codex.overview.groupNeeds
import no.pradhan.agentview.nativeapp.codex.overview.minutesText
import no.pradhan.agentview.nativeapp.codex.overview.withEstimate
import no.pradhan.agentview.nativeapp.codex.parseWhen
import no.pradhan.agentview.nativeapp.codex.priorityLabel
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.staleAsks
import no.pradhan.agentview.nativeapp.codex.stripWhen
import no.pradhan.agentview.nativeapp.codex.taskChatPrompt
import no.pradhan.agentview.nativeapp.codex.tasks.LINK_LIMIT
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.codex.tasks.historyOf
import no.pradhan.agentview.nativeapp.codex.tasks.historyTime
import no.pradhan.agentview.nativeapp.codex.tasks.linkDomain
import no.pradhan.agentview.nativeapp.codex.tasks.linkPath
import no.pradhan.agentview.nativeapp.codex.tasks.linksIn
import no.pradhan.agentview.nativeapp.codex.tasks.moveRule
import no.pradhan.agentview.nativeapp.codex.tasks.parseLog
import no.pradhan.agentview.nativeapp.codex.tasks.parseRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.removeSession
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf
import no.pradhan.agentview.nativeapp.codex.tasks.takeTags
import no.pradhan.agentview.nativeapp.codex.tidyInput
import no.pradhan.agentview.nativeapp.codex.toggleCheck
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.wiki.agoText
import no.pradhan.agentview.nativeapp.codex.withRule
import no.pradhan.agentview.nativeapp.sessions.segmentOf
import no.pradhan.agentview.nativeapp.ui.ApprovalCard
import no.pradhan.agentview.nativeapp.ui.ApprovalFact
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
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
import no.pradhan.agentview.nativeapp.ui.SwipeLabel
import no.pradhan.agentview.nativeapp.ui.SwipeRow
import no.pradhan.agentview.nativeapp.ui.SwipeSide
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import kotlin.coroutines.cancellation.CancellationException

private const val TITLE_DELAY_MS = 500L
private const val PRIORITY_LEVELS = 4

// The task sheet: title and notes are edited locally and saved on close (editorPatch); the field sections are in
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
    raiseWith: List<String>,
    from: Row?,
    onMeeting: (Row) -> Unit,
    onRaise: (String, String) -> Unit,
    onAsk: (Row) -> Unit,
    onChat: ((String?) -> String) -> Unit,
    onOpenChat: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var title by remember(row.key) { mutableStateOf(row.title ?: "") }
    var text by remember(row.key) { mutableStateOf(row.text ?: "") }
    var pickDue by remember { mutableStateOf(false) }
    val uri = LocalUriHandler.current
    val latest by rememberUpdatedState(row)
    val commit = {
        val patch = editorPatch(latest, title, text)
        if (patch.isNotEmpty()) actions.edit(latest, patch)
    }
    Sheet(
        onDismiss = {
            commit()
            onDismiss()
        },
        title = "Task",
        action = {
            IconBtn("close", "Close", {
                commit()
                onDismiss()
            })
        }
    ) {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            FieldLabel("Title")
            TextField(title, { title = it }, placeholder = "Title", style = Type.title)
            closedMeta(
                row
            )?.let { c ->
                Group {
                    ListRow(
                        c.text,
                        trailing = c.url?.let { u -> { IconBtn("link-external", "Evidence", { uri.openUri(u) }) } }
                    )
                }
            }
            FieldLabel("Notes")
            TextField(text, { text = it }, placeholder = "Notes", minLines = 3)
            NoteLinks(hub, text)
            Checklist(text, !hub.readOnly && (row.status == "open" || row.status == "done")) { text = it }
            TaskReply(row, actions, replies)
            RelatedSection(items, meetings, row, now) { r ->
                commit()
                onDismiss()
                onMeeting(r)
            }
            DueField(row, now, hub.readOnly, actions) { pickDue = true }
            SnoozeField(row, meetings, now, actions)
            PriorityField(row, actions)
            if (row.status == "open") {
                RepeatField(row, text, now) { text = it }
                if (estimateMinutes(title) == null) EstimateField(row, title, items) { title = it }
            }
            TagsField(row, actions)
            if (row.status == "open" || row.status == "done") TimeSpentField(row, actions)
            TimeLogSection(row, actions, hub.readOnly)
            HistorySection(row, now)
            if (raiseWith.isNotEmpty()) RaiseField(raiseWith) { p -> onRaise(p, title) }
            EditorButtons(hub, row, {
                latest
            }, title, text, from, actions, commit, { title = it }, { text = it }, onMeeting, onAsk, onChat, onOpenChat, onDismiss)
        }
    }
    if (pickDue) {
        DateSheet(DuePick(row.at, remind = row.remind), now, cadence = false, reminder = true, { p ->
            val at = p?.at
            if (at != row.at) {
                val moved = moveRule(text, row.at, at, now)
                if (moved != null) text = moved
                actions.due(row, at, moved)
            }
            if (p != null && p.remind != row.remind) actions.edit(row, mapOf("remind" to p.remind))
        }, { pickDue = false })
    }
}

// The editor's buttons by status; Tidy rewrites the sheet's title and notes from the hub's parse.
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EditorButtons(
    hub: Hub,
    row: Row,
    latest: () -> Row,
    title: String,
    text: String,
    from: Row?,
    actions: TaskActions,
    commit: () -> Unit,
    onTitle: (String) -> Unit,
    onText: (String) -> Unit,
    onMeeting: (Row) -> Unit,
    onAsk: (Row) -> Unit,
    onChat: ((String?) -> String) -> Unit,
    onOpenChat: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val copyText = rememberCopyText()
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        StatusButtons(row, latest, text, actions, commit, onText, onDismiss)
        val other = otherProfile(row.profile)
        Button("Move to ${profileLabel(other)}", { actions.move(row, other) })
        if (from != null) {
            Button("Open meeting", {
                commit()
                onDismiss()
                onMeeting(from)
            }, icon = "record")
        }
        SourceButton(row, commit, onOpenChat)
        Button("Ask Claude", {
            commit()
            onAsk(latest())
            onDismiss()
        })
        if (row.status == "open" && !hub.readOnly) TidyButton(hub, row, latest, title, text, actions, onTitle, onText)
        Button(
            "Start a chat…",
            {
                commit()
                onChat { repo ->
                    taskChatPrompt(
                        row.id,
                        row.status,
                        title,
                        text,
                        row.sourceUrl,
                        repo != null && segmentOf(repo) == row.profile
                    )
                }
                onDismiss()
            }
        )
        row.draft?.takeIf { it.isNotBlank() }?.let { d ->
            Button(
                "Copy draft",
                {
                    copyText(d, "Draft")
                },
                icon = "copy"
            )
        }
        Button("Delete", {
            actions.delete(row)
            onDismiss()
        }, variant = ButtonVariant.Danger)
    }
}

// Done, Not done, Restore and Make task, as the row's status allows.
@Composable
private fun StatusButtons(
    row: Row,
    latest: () -> Row,
    text: String,
    actions: TaskActions,
    commit: () -> Unit,
    onText: (String) -> Unit,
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
    if (canMarkNotDone(
            row
        )
    ) {
        Button(
            "Not done",
            {
                actions.notDone(latest(), text)
                onText(notDonePatch(null, text)["text"] as String)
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

// The task's source: its chat opens in the app, any other http(s) link in the browser.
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

// Tidy: the hub parses title and notes and the reply replaces them; a parsed time is kept only when the task has none.
@Composable
private fun TidyButton(
    hub: Hub,
    row: Row,
    latest: () -> Row,
    title: String,
    text: String,
    actions: TaskActions,
    onTitle: (String) -> Unit,
    onText: (String) -> Unit
) {
    var tidying by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Button(if (tidying) "Tidying…" else "Tidy", {
        tidying = true
        scope.launch {
            try {
                val p = hub.parseTask(tidyInput(title, text), row.profile)
                onTitle(p.title)
                onText(p.details ?: "")
                if (p.at != null && latest().at == null) actions.edit(latest(), mapOf("at" to p.at))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                actions.say("Not tidied: ${e.message}")
            } finally {
                tidying = false
            }
        }
    }, variant = ButtonVariant.Plain, icon = "wand", enabled = !tidying)
}

// The http(s) links in the notes as typed (web Links in TaskDraft.tsx): the page title, else the domain; a tap opens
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
            ShowAll(urls.size, { all = true }, Modifier)
        }
    }
}

// The "- [ ]" lines of the notes as rows that tick on a tap; both change the sheet's notes, which the sheet saves on
// close.
@Composable
private fun Checklist(text: String, canAdd: Boolean, onText: (String) -> Unit) {
    val checks = remember(text) { checkItems(text) }
    var label by remember { mutableStateOf("") }
    Column {
        if (checks.isNotEmpty()) {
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
        if (canAdd) {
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
    }
}

// Quick capture: "call the bank tomorrow 9 #home" becomes a task due tomorrow 09:00 tagged home; the sheet stays open
// to add more.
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
    var priority by remember { mutableStateOf(0) }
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
            val body = (c.repeat ?: rule)?.let { withRule(notes.trim(), it) } ?: notes.trim()
            val extra =
                buildMap<String, Any?> {
                    if (priority > 0) {
                        put(
                            "priority",
                            priority
                        )
                    }
                    if (c.tags.isNotEmpty()) {
                        put(
                            "tags",
                            c.tags.joinToString(" ")
                        )
                    }
                    pick?.remind?.let { put("remind", it) }
                }
            val captured = if (body.isNotEmpty()) "${c.title}\n$body" else c.title
            if (hub.codex.capture(captured, "open", target, c.at, extra) != null) {
                if (profile == null) hub.codexProfile = target
                val line = c.title + (c.at?.let { " · ${whenText(it, now)}" } ?: "")
                onAdded(line)
                added = line
                title = ""
                notes = ""
                pick = null
                priority = 0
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
            val hint = listOfNotNull(
                parsed.at?.let { "Due ${whenText(it, now)}" },
                parsed.repeat?.substringAfter("Repeats: "),
                parsed.tags.takeIf { it.isNotEmpty() }?.joinToString(" ") { "#$it" }
            ).joinToString(" · ")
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
                            repeatLabel(p.cadence).takeIf { p.cadence != "never" },
                            p.remind?.let(::remindLabel)
                        ).joinToString(" · ")
                    },
                    { pickDue = true },
                    icon = "calendar",
                    on = picked,
                    quiet = !picked
                )
                Chip(
                    "Priority: ${priorityLabel(priority)}",
                    { priority = (priority + PRIORITY_LEVELS - 1) % PRIORITY_LEVELS },
                    on = priority > 0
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
            reminder = true,
            { pick = it },
            { pickDue = false }
        )
    }
}

class Capture(val title: String, val at: Long?, val tags: List<String>, val repeat: String?)

// How the add sheet reads a typed task (web quickAdd.ts parseCapture): a picked date wins, else a "every monday 9"
// rule, else a time in the text; then the estimate moves to the end of the title.
fun parseCapture(typed: String, pickedAt: Long?, picked: Boolean, now: Long): Capture {
    val t = typed.trim()
    val (plain, tags) = takeTags(t)
    val rep = if (picked) null else parseRepeat(plain, now)
    val w = if (picked || rep != null) null else parseWhen(plain, now)
    val at = if (picked) pickedAt else rep?.at ?: w?.at
    val name = if (rep != null) rep.title else stripWhen(plain, w).ifEmpty { plain }
    return Capture(if (t.isEmpty()) "" else withEstimate(name.ifEmpty { t }), at, tags, rep?.text)
}

@Composable
fun NeedsSheet(
    needs: List<Need>,
    queue: List<Row>,
    ignored: List<Ignored>,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    hub: Hub,
    onOpen: (Row) -> Unit,
    onAsk: (Row) -> Unit,
    onReview: () -> Unit,
    onPerson: (String) -> Unit,
    onMeeting: (Row) -> Unit,
    onJob: (Row) -> Unit,
    onDismiss: () -> Unit
) {
    var all by remember { mutableStateOf(setOf<String>()) }
    var onlyStale by remember { mutableStateOf(false) }
    val old = staleAsks(queue, now)
    val filtered = onlyStale && old.isNotEmpty()
    LaunchedEffect(onlyStale, old.size) { if (onlyStale && old.isEmpty()) onlyStale = false }
    LaunchedEffect(needs.size, queue.size) { if (needs.isEmpty() && queue.isEmpty()) onDismiss() }
    Sheet(onDismiss, "Needs you", padded = false) {
        groupNeeds(needs).forEach { (label, rows) ->
            SectionHeader(label, rows.size.toString())
            val shown = if (label in all) rows else rows.take(NEEDS_CAP)
            Group {
                shown.forEachIndexed { i, n ->
                    if (i > 0) Hairline()
                    key(n.keys.joinToString()) {
                        NeedRow(
                            n,
                            now,
                            actions,
                            hub,
                            onOpen,
                            { onlyStale = true },
                            onReview,
                            onPerson,
                            onMeeting,
                            onJob
                        )
                    }
                }
            }
            if (shown.size < rows.size) ShowAll(rows.size, { all = all + label })
        }
        ReplySection(
            if (filtered) old else queue,
            filtered,
            { onlyStale = false },
            now,
            actions,
            replies,
            onOpen,
            onAsk
        )
        if (!filtered && ignored.isNotEmpty()) IgnoredSection(ignored)
    }
}

// web TaskTimeLog: each focus session newest first with a Remove that takes its minutes off spent, then the time added
// by hand.
@Composable
private fun TimeLogSection(row: Row, actions: TaskActions, readOnly: Boolean) {
    var open by remember { mutableStateOf(false) }
    val sessions = parseLog(row.str("time_log")).sortedByDescending { it.at }
    val byHand = (row.long("spent") ?: 0L) - sessions.sumOf { it.min }
    if (sessions.isEmpty() && byHand <= 0) return
    SectionHeader("Time log", sessions.size.takeIf { it > 0 }?.toString(), open, { open = !open })
    if (!open) return
    Group {
        sessions.forEachIndexed { i, s ->
            if (i > 0) Hairline()
            ListRow(
                "${weekdayDate(s.at)} ${clock(s.at)}",
                minutesText(s.min),
                trailing = if (readOnly) {
                    null
                } else {
                    (
                        {
                            IconBtn(
                                "close",
                                "Remove ${minutesText(s.min)}",
                                {
                                    actions.change(
                                        row,
                                        removeSession(row.str("time_log"), row.long("spent"), s.id),
                                        "Removed ${minutesText(s.min)}"
                                    )
                                }
                            )
                        }
                        )
                }
            )
        }
    }
    if (byHand > 0) {
        Text(
            "Earlier or added by hand: ${minutesText(byHand)}",
            Modifier.padding(horizontal = Tokens.listPad),
            style = Type.footnote,
            color = av.fgMuted
        )
    }
}

// web TaskEditor History: when the status, due date and assignee last changed.
@Composable
private fun HistorySection(row: Row, now: Long) {
    var open by remember { mutableStateOf(false) }
    val history = historyOf(row)
    if (history.isEmpty()) return
    SectionHeader("History", history.size.toString(), open, { open = !open })
    if (!open) return
    Group {
        history.forEachIndexed { i, h ->
            if (i > 0) Hairline()
            ListRow(h.title, historyTime(h.at, now))
        }
    }
}

@Composable
private fun IgnoredSection(list: List<Ignored>) {
    val uri = LocalUriHandler.current
    var open by remember { mutableStateOf(false) }
    var all by remember { mutableStateOf(false) }
    SectionHeader("Ignored today", list.size.toString(), open, { open = !open })
    if (!open) return
    Group {
        (if (all) list else list.take(NEEDS_CAP)).forEachIndexed { i, e ->
            if (i > 0) Hairline()
            ListRow(
                e.from,
                e.gist,
                lines = 1,
                metaLines = 1,
                trailing = { safeHref(e.url)?.let { href -> IconBtn("link-external", "Open", { uri.openUri(href) }) } }
            )
        }
    }
    if (!all && list.size > NEEDS_CAP) ShowAll(list.size, { all = true })
}

@Composable
private fun NeedRow(
    n: Need,
    now: Long,
    actions: TaskActions,
    hub: Hub,
    onOpen: (Row) -> Unit,
    onStale: () -> Unit,
    onReview: () -> Unit,
    onPerson: (String) -> Unit,
    onMeeting: (Row) -> Unit,
    onJob: (Row) -> Unit
) {
    when (n) {
        is Need.FailedJobRow -> ListRow(
            "${jobName(n.job)} failed",
            listOfNotNull(
                firstLine(n.run.str("output")).ifEmpty { null },
                n.run.long("finished_at")?.let { agoText(it, now) }
            ).joinToString(" · "),
            onClick = { onJob(n.job) },
            trailing = {
                Button(
                    "Run again",
                    { runJobNow(hub, actions, n.job) },
                    variant = ButtonVariant.Tinted,
                    size = ButtonSize.Sm,
                    enabled = canRunNow(n.job, listOf(n.run), now)
                )
            }
        )
        is Need.StaleAsks -> ListRow(
            "${plural(n.count, "ask")} older than $STALE_DAYS days",
            "oldest ${agoShort(n.oldest, now)}",
            onClick = onStale
        )
        is Need.Wiki -> ListRow(
            "${n.count} wiki ${if (n.count == 1) "claim waits" else "claims wait"} for you",
            "Review all",
            onClick = onReview,
            trailing = { Button("Review", onReview, variant = ButtonVariant.Tinted, size = ButtonSize.Sm) }
        )
        is Need.JustEnded -> {
            val copyText = rememberCopyText()
            ListRow(
                meetingTitle(n.meeting),
                "Just ended · ${plural(n.actions.size, "action")} for you",
                onClick = { onMeeting(n.meeting) },
                trailing = {
                    MoreButton { close ->
                        MenuItem(
                            "Copy follow-up",
                            "mail",
                            {
                                close()
                                copyText(followUpText(n.meeting, n.actions), "Follow-up")
                            }
                        )
                    }
                }
            )
        }
        is Need.Slack -> NeedCard(
            n.bullet.title,
            "Slack" + (n.bullet.why.takeIf { it.isNotEmpty() }?.let { " · $it" } ?: ""),
            n.bullet.url,
            { dismissNeed(hub, actions, n) },
            null,
            !hub.readOnly,
            {
                noteNeed(
                    hub,
                    actions,
                    listOf(n.bullet.title, n.bullet.why).filter { it.isNotEmpty() }.joinToString(": "),
                    n.bullet.url,
                    n.profile,
                    n
                )
            }
        ) {
            taskNeed(
                hub,
                actions,
                listOf(n.bullet.title, n.bullet.why).filter { it.isNotEmpty() }.joinToString(": "),
                n.profile,
                mapOf("text" to n.bullet.url),
                n
            )
        }
        is Need.Dm -> NeedCard(
            chatName(n.chat),
            listOfNotNull(
                listOfNotNull("DM", n.chat.long("last_at")?.let { agoText(it, now) }).joinToString(" · "),
                n.chat.str("summary")?.ifEmpty { null }
            ).joinToString("\n"),
            n.chat.str("url"),
            { dismissNeed(hub, actions, n) },
            n.chat.str("name")?.trim()?.ifEmpty { null }?.let { name -> { onPerson(name) } },
            !hub.readOnly,
            {
                noteNeed(
                    hub,
                    actions,
                    listOfNotNull(chatName(n.chat), n.chat.str("summary")?.ifEmpty { null }).joinToString(": "),
                    n.chat.str("url"),
                    n.chat.profile,
                    n
                )
            }
        ) {
            taskNeed(
                hub,
                actions,
                "Reply to ${chatName(n.chat)}",
                n.chat.profile,
                mapOf(
                    "text" to listOfNotNull(n.chat.str("summary"), n.chat.str("url")).joinToString("\n\n")
                        .ifEmpty { null },
                    "source" to "slack",
                    "people" to "${chatName(n.chat)} · DM"
                ),
                n
            )
        }
    }
}

internal fun dismissNeed(hub: Hub, actions: TaskActions, n: Need) {
    if (hub.hideNeed(n)) actions.undoable("Dismissed") { hub.restoreNeed(n) }
}

private fun taskNeed(
    hub: Hub,
    actions: TaskActions,
    title: String,
    profile: String,
    fields: Map<String, Any?>,
    n: Need
) {
    val made = hub.codex.capture(title, "open", profile, null, fields) ?: return
    hub.hideNeed(n)
    actions.undoable("Added to Tasks") {
        hub.codex.update(made, mapOf("deleted" to true))
        hub.restoreNeed(n)
    }
}

private fun noteNeed(hub: Hub, actions: TaskActions, title: String, text: String?, profile: String, n: Need) {
    val made = hub.codex.capture(title, "note", profile, null, mapOf("text" to text))
    if (made == null) {
        actions.say(NOTE_FAILED)
        return
    }
    hub.hideNeed(n)
    actions.undoable(NOTED) {
        hub.codex.update(made, mapOf("deleted" to true))
        hub.restoreNeed(n)
    }
}

// A left swipe dismisses; the row leaves with the data, so the box never settles open.
@Composable
private fun DismissSwipe(onDismiss: () -> Unit, content: @Composable () -> Unit) = SwipeRow(
    onStart = null,
    onEnd = onDismiss,
    background = { side ->
        if (side == SwipeSide.End) {
            SwipeLabel(
                av.warnContainer,
                "close",
                "Dismiss",
                av.onWarnContainer
            )
        } else {
            SwipeLabel(av.groupCard)
        }
    },
) { Box(Modifier.background(av.groupCard)) { content() } }

@Composable
private fun NeedCard(
    title: String,
    meta: String,
    url: String?,
    onDismiss: () -> Unit,
    onOpen: (() -> Unit)?,
    canNote: Boolean,
    onNote: () -> Unit,
    onTask: () -> Unit
) {
    val uri = LocalUriHandler.current
    DismissSwipe(onDismiss) {
        ListRow(title, meta, metaLines = 5, onClick = onOpen, menu = { close ->
            MenuItem("Make task", "add", {
                close()
                onTask()
            })
            safeHref(url)?.let { href ->
                MenuItem("Open in Slack", "link", {
                    close()
                    uri.openUri(href)
                })
            }
            MenuItem("Nothing asked", "note", {
                close()
                onNote()
            }, enabled = canNote)
            MenuItem("Dismiss", "close", {
                close()
                onDismiss()
            })
        })
    }
}

// web TaskDraft Draft: the reply of a Slack ask as an ApprovalCard; up to 3 suggestions picked by Tabs, Send posts the
// text as shown, Not now skips the ask. A needs-you ask's draft is a holding note and Send is quiet.
@Composable
private fun TaskReply(row: Row, actions: TaskActions, replies: ReplyOps) {
    val ask = row.source == "slack" && (row.status == "open" || row.status == "suggested")
    val list = if (ask) suggestionsOf(row.draft, row.str("solutions")) else emptyList()
    if (list.isEmpty()) return
    var pick by remember(row.key) { mutableStateOf(0) }
    var busy by remember(row.key) { mutableStateOf(false) }
    var error by remember(row.key) { mutableStateOf("") }
    val chosen = list.getOrElse(pick) { list[0] }
    val mine = needsMine(row)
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
            replies.send(row, t, draftChanged(t, row.draft)) { ok, failure ->
                busy = false
                if (!ok) error = failure ?: ""
            }
        },
        facts = row.people?.let { listOf(ApprovalFact("To", it)) }.orEmpty(),
        onNotNow = {
            busy = true
            replies.skip(row) { busy = false }
        },
        onEdit = { t -> actions.edit(row, draftPatch(t)) },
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
