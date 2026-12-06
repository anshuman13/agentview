package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.update
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.chat.composer.AttachButton
import no.pradhan.agentview.nativeapp.chat.composer.appendWord
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceButton
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DEFAULT_RECIPES
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.guessProfile
import no.pradhan.agentview.nativeapp.codex.ideaTitle
import no.pradhan.agentview.nativeapp.codex.matchRecipes
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.isLive
import no.pradhan.agentview.nativeapp.codex.meetings.joinMinutes
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overdue
import no.pradhan.agentview.nativeapp.codex.pickIdeas
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.PlanSlot
import no.pradhan.agentview.nativeapp.codex.tasks.PlanTask
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.planToday
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural

@Composable
fun AskBar(hub: Hub, st: CodexState, profile: String?) {
    val text by hub.codexDraft.collectAsStateWithLifecycle()
    val uploading by hub.codexUploads.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val guess = profile ?: picked ?: remember(text, st.meetings) { guessProfile(text, st.meetings, hub.codexProfile) }
    val send = {
        val q = text.trim()
        if (q.isNotEmpty() && uploading == 0) {
            val p = guess
            picked = null
            hub.askCodex(askIn(st, q, p), p)
            hub.setCodexDraft("")
        }
    }
    val recipes = remember(text) { matchRecipes(DEFAULT_RECIPES, text) }
    Column {
        if (profile == null && text.isNotBlank()) {
            Row(Modifier.padding(start = Tokens.listPad, top = Tokens.sp3)) {
                Chip(profileLabel(guess), {
                    picked = if (guess == WORK) PERSONAL else WORK
                }, tone = if (guess == WORK) ChipTone.Work else ChipTone.Personal)
            }
        }
        if (recipes.isNotEmpty()) {
            Group {
                recipes.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    ListRow(r.title, onClick = { hub.setCodexDraft(r.text) })
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp3),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AttachButton(hub, { n ->
                hub.codexUploads.update {
                    it + n
                }
            }, choose = false) { mark -> hub.setCodexDraft(appendWord(hub.codexDraft.value, "$mark ")) }
            TextField(
                text,
                hub::setCodexDraft,
                Modifier.weight(1f),
                placeholder = if (uploading > 0) "Uploading image…" else "Ask Codex or type /",
                singleLine = true,
                pill = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { send() })
            )
            val dictation = remember { Dictation() }
            VoiceButton({ spoken, final ->
                dictation.apply(text, text.length, spoken, final)?.let {
                    hub.setCodexDraft(it.first)
                }
            }, { hub.notify(it) })
            IconBtn("send", "Send", {
                send()
            }, enabled = text.isNotBlank() && uploading == 0, on = text.isNotBlank() && uploading == 0)
        }
    }
}

private class OverviewData(
    val s: Split,
    val mt: Meetings,
    val today: Today,
    val risk: Map<String, String>
)

@Composable
private fun rememberOverviewData(st: CodexState, profile: String?, now: Long, brief: Boolean): OverviewData {
    val s = remember(st.items, profile, now / MINUTE_MS) { split(st.items, profile, now) }
    val mt = remember(st.meetings, profile, now / MINUTE_MS) { meetingsOf(st.meetings, profile, now) }
    val today = remember(s, mt, st.meetings, brief) {
        overviewToday(s, listOfNotNull(mt.next).filter { it !in mt.today } + mt.today, now, st.meetings, brief)
    }
    val risk = remember(s, st.meetings, profile) { riskNotes(s, st.meetings, profile, now) }
    return OverviewData(s, mt, today, risk)
}

private const val MORNING_READ = "morning:read"
private val COUNT_KINDS = setOf("more", "undated", "unassigned")

// Home (web Overview.tsx): Today only, the unread morning brief as its first row; with nothing for today one line and
// up to 3 Ideas. Plan your day opens from the header's More menu (planning).
@Composable
fun OverviewPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    planning: Boolean,
    onPlanClose: () -> Unit,
    onOpen: (Row) -> Unit,
    onTasks: (String?) -> Unit,
    onMeeting: (Row) -> Unit
) {
    var read by remember { mutableStateOf(hub.prefs.getStringSet(MORNING_READ, emptySet()).orEmpty()) }
    val mornings = remember(st.briefs, profile, now / MINUTE_MS) { morningBriefs(st.briefs, profile, now) }
    val unread = mornings.filter { it.key !in read }
    var reading by remember { mutableStateOf<List<Row>?>(null) }
    val d = rememberOverviewData(st, profile, now, unread.isNotEmpty())
    var plan by remember { mutableStateOf<List<PlanSlot>?>(null) }
    val closePlan by rememberUpdatedState(onPlanClose)
    LaunchedEffect(planning) {
        if (!planning) return@LaunchedEffect
        val slots = proposePlan(d, now)
        if (slots.isEmpty()) {
            actions.say("No estimated task fits the free time today")
            closePlan()
        } else {
            plan = slots
        }
    }
    val failedCalendars = remember(st.scans) { failedCalendars(st.scans) }
    val brief = unread.firstOrNull()?.let { b ->
        BriefRow(liveBrief(st, b, now).headline) {
            reading = unread
            read = (read.filter { k -> mornings.any { it.key == k } } + unread.map { it.key }).toSet()
            hub.prefs.edit().putStringSet(MORNING_READ, read).apply()
        }
    }
    val empty = d.today.entries.all { it.kind in COUNT_KINDS }
    LazyColumn(Modifier.fillMaxSize()) {
        if (failedCalendars.isNotEmpty()) {
            item(key = "failed-calendars") { CalendarNotice(hub, failedCalendars) }
        }
        if (d.today.entries.isNotEmpty()) todaySection(d, now, actions, brief, onOpen, onMeeting, onTasks)
        if (empty) {
            item(key = "nothing") { EmptyState("Nothing for today") }
            ideasSection(hub, st, d, now)
        }
        plan?.let { p ->
            planSection(p, { plan = it }, actions) {
                plan = null
                onPlanClose()
            }
        }
        item(key = "end") { Spacer(Modifier.padding(bottom = Tokens.sp20)) }
    }
    reading?.let { MorningSheet(st, it, profile, now) { reading = null } }
}

@Composable
private fun CalendarNotice(hub: Hub, failed: List<SyncScan>) {
    Column {
        failed.forEach { h ->
            ListRow(
                calendarFailText(h, failed.size),
                h.ok?.let { "Last synced ${clock(it)}" } ?: "Never synced",
                trailing = if (hub.readOnly) {
                    null
                } else {
                    { Button("Reconnect", { hub.openConnectors(calendarAccount(h)) {} }, size = ButtonSize.Sm) }
                }
            )
        }
    }
}

private class BriefRow(val meta: String, val onOpen: () -> Unit)

private fun liveBrief(st: CodexState, b: Row, now: Long) = liveMorning(
    parseMorningRows(b.str("rows")),
    st.items.filter { it.profile == b.profile }.map { LiveItem(it.id, it.status, it.deleted) },
    st.meetings.filter { it.profile == b.profile }.map { LiveMeeting(it.id, it.startsAt, it.endsAt, it.deleted) },
    now,
)

// The morning briefs in a sheet (web MorningSheet): each a live headline, the text stored at brief time as a muted
// line, then one "Topic: status" line each without ended meetings and done tasks; a task opens on tap.
@Composable
private fun MorningSheet(st: CodexState, briefs: List<Row>, profile: String?, now: Long, onDismiss: () -> Unit) {
    Sheet(onDismiss, "Morning brief") {
        for (b in briefs) {
            val live = liveBrief(st, b, now)
            Column(Modifier.padding(bottom = Tokens.sp8)) {
                val where = if (b.profile == "work") "Work" else "Personal"
                Text((if (profile == null) "$where · " else "") + live.headline, style = Type.headline, color = av.fg)
                b.text?.takeIf { it.isNotEmpty() }?.let { t ->
                    Text(
                        (b.long("to_at")?.let { "At ${clock(it)}: " } ?: "") + t,
                        style = Type.footnote,
                        color = av.fgMuted,
                        modifier = Modifier.padding(top = Tokens.sp2)
                    )
                }
                MorningLines(st, b, live.rows)
            }
        }
    }
}

@Composable
private fun MorningLines(st: CodexState, b: Row, rows: List<MorningRow>) {
    Column {
        for (l in morningLines(rows)) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = av.fg, fontWeight = FontWeight.SemiBold)) { append("${l.label}: ") }
                    append(l.text)
                },
                style = Type.subheadline,
                color = av.fgMuted,
                modifier = Modifier.padding(top = Tokens.sp2),
            )
        }
        for ((section, label) in TASK_SECTIONS) TaskLines(st, b, label, taskRows(rows, section))
    }
}

// One task section of a brief ("Closed:", "Maybe:"), each task in accent while it still exists.
@Composable
private fun TaskLines(st: CodexState, b: Row, label: String, list: List<TaskRow>) {
    if (list.isEmpty()) return
    Column {
        Text(
            "$label:",
            style = Type.subheadline,
            color = av.fg,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(top = Tokens.sp2)
        )
        for (c in list) {
            val task = st.items.any { it.profile == b.profile && it.id == c.item }
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = if (task) av.accent else av.fg)) { append(c.title) }
                    if (c.meta.isNotEmpty()) append(" (${c.meta})")
                },
                style = Type.subheadline,
                color = av.fgMuted,
                modifier = Modifier.fillMaxWidth().padding(top = Tokens.sp2),
            )
        }
    }
}

private const val IDEAS_HIDDEN = "ideas:hidden:list"
private const val IDEAS_HIDDEN_KEPT = 50

// Muse's Ideas: up to three open tasks an agent could take on, each as "I can help: …"; Start asks Codex about it,
// Not now hides it.
private fun LazyListScope.ideasSection(hub: Hub, st: CodexState, d: OverviewData, now: Long) {
    item(key = "ideas") {
        var hidden by remember {
            mutableStateOf(hub.prefs.getString(IDEAS_HIDDEN, "").orEmpty().split("\n").filter { it.isNotEmpty() })
        }
        val ideas = remember(d.s, hidden) { pickIdeas(d.s.overdue + d.s.today + d.s.later, hidden.toSet()) }
        if (ideas.isEmpty()) return@item
        val start = { r: Row -> hub.askCodex(askIn(st, "Help me with this item.", r.profile, r), r.profile) }
        Column {
            SectionHeader("Ideas")
            ideas.forEach { r ->
                val due = r.at
                val meta = when {
                    due == null -> "No due date"
                    due < now -> "Overdue · was due ${whenText(due, now)}"
                    else -> "Due ${whenText(due, now)}"
                }
                ListRow(ideaTitle(shownTitle(r)), meta, onClick = { start(r) }, trailing = {
                    IconBtn("close", "Not now", {
                        hidden = (hidden - r.key + r.key).takeLast(IDEAS_HIDDEN_KEPT)
                        hub.prefs.edit().putString(IDEAS_HIDDEN, hidden.joinToString("\n")).apply()
                    })
                })
            }
        }
    }
}

private fun LazyListScope.todaySection(
    d: OverviewData,
    now: Long,
    actions: TaskActions,
    brief: BriefRow?,
    onOpen: (Row) -> Unit,
    onMeeting: (Row) -> Unit,
    onTasks: (String?) -> Unit
) {
    val entries = d.today.entries
    val done = todayDone(d.s, now)
    val folded = entries.firstOrNull { it.kind == "fold" }?.keys?.mapNotNull { d.today.rows[it] }
    item(key = "today") {
        val head: (@Composable RowScope.() -> Unit)? =
            if (done == null && folded == null) null else { { TodayHead(folded, done, actions) } }
        SectionHeader("Today", action = head)
    }
    item(key = "today:rows") {
        Column {
            entries.forEach { x ->
                val row = x.key?.let { d.today.rows[it] }
                when {
                    x.kind == "brief" -> brief?.let { BriefListRow(it) }
                    x.kind == "fold" -> OverdueFoldRow(x.keys.size) { onTasks(null) }
                    row == null -> {}
                    x.kind == "meeting" -> MeetingRow(row, now) { onMeeting(row) }
                    else -> TaskRowView(
                        row,
                        now,
                        actions,
                        today = TodayRowText(x.kind == "late", d.risk[row.key]),
                        onOpen = { onOpen(row) }
                    )
                }
            }
            TodayCounts(entries, onTasks)
        }
    }
}

// Today's header: Move N overdue to today when overdue folds, and the "N of M done" badge.
@Composable
private fun TodayHead(folded: List<Row>?, done: String?, actions: TaskActions) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (folded != null) {
            Button("Move ${folded.size} overdue to today", {
                actions.moveToToday(folded)
            }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        }
        if (done != null) Badge(done, BadgeTone.Quiet)
    }
}

@Composable
private fun BriefListRow(b: BriefRow) =
    ListRow("Morning brief", b.meta.ifEmpty { null }, leading = { AvIcon("note") }, onClick = b.onOpen)

// web TodayList: "N more in Tasks", "N without a date" and "N from recent meetings" as one muted line of links.
@Composable
private fun TodayCounts(entries: List<TodayEntry>, onTasks: (String?) -> Unit) {
    val counts = entries.filter { it.kind in COUNT_KINDS }
    if (counts.isEmpty()) return
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        counts.forEach { x ->
            val (text, at) = when (x.kind) {
                "more" -> "${x.count} more in Tasks" to null
                "undated" -> "${x.count} without a date" to "nodate"
                else -> "${x.count} from recent meetings" to "unassigned"
            }
            Text(
                text,
                Modifier.clickable { onTasks(at) }.padding(vertical = Tokens.sp4),
                style = Type.footnote,
                color = av.fgMuted
            )
        }
    }
}

// Proposes slots for today's estimated tasks in the free work gaps (web PlanDay).
private fun proposePlan(d: OverviewData, now: Long): List<PlanSlot> {
    val busy = d.mt.today.filter {
        it.endsAt != null && it.endsAt!! > it.startsAt!! && it.endsAt!! - it.startsAt!! < ALL_DAY_MS
    }.map { it.startsAt!! to it.endsAt!! }
    return planToday(d.today.todo.map { PlanTask(it, it.at, hasTime(it.at)) }, busy, now)
}

// The proposed plan: Accept sets each task's due time, with one undo; Close drops the rest.
private fun LazyListScope.planSection(
    plan: List<PlanSlot>,
    onPlan: (List<PlanSlot>?) -> Unit,
    actions: TaskActions,
    onClose: () -> Unit
) {
    fun accept(slots: List<PlanSlot>) {
        for (x in slots) actions.edit(x.task.row, mapOf("at" to x.span.first))
        val left = plan.filter { it !in slots }
        if (left.isEmpty()) onClose() else onPlan(left)
        actions.undoable("Planned ${plural(slots.size, "task")}") {
            slots.forEach { actions.edit(it.task.row, mapOf("at" to it.task.row.at)) }
        }
    }
    item(key = "plan") {
        SectionHeader("Plan your day", action = {
            Button("Close", onClose, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        })
    }
    item(key = "plan:rows") {
        Column {
            plan.sortedBy { it.span.first }.forEach { x ->
                ListRow(shownTitle(x.task.row), "${clock(x.span.first)} - ${clock(x.span.second)}", trailing = {
                    Button("Accept", { accept(listOf(x)) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                })
            }
            Button("Accept all", {
                accept(plan)
            }, Modifier.padding(start = Tokens.listPad), variant = ButtonVariant.Filled, size = ButtonSize.Sm)
        }
    }
}

// A Today meeting: its time, or "Starts in N min" with Join when it is about to start; Live while it runs.
@Composable
private fun MeetingRow(m: Row, now: Long, onClick: () -> Unit) {
    val live = isLive(m, now)
    val soon = joinMinutes(m, now)
    val link = safeHref(m.str("calendar_url"))
    val uri = LocalUriHandler.current
    val meta = if (soon != null) "Starts in $soon min" else clock(m.startsAt!!)
    ListRow(meetingTitle(m), meta, onClick = onClick, trailing = {
        if (live) {
            Badge("Live", BadgeTone.Running)
        } else if (link != null && soon != null) {
            Button("Join", {
                uri.openUri(link)
            }, icon = "device-camera-video", variant = ButtonVariant.Filled, size = ButtonSize.Sm)
        }
    })
}

@Composable
internal fun OverdueFoldRow(count: Int, onClick: () -> Unit) =
    ListRow("$count overdue", "Open Tasks to go through them", trailing = {
        Badge(OVERDUE, BadgeTone.Failed)
    }, onClick = onClick)
