package no.pradhan.agentview.nativeapp.codex.overview

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.update
import no.pradhan.agentview.nativeapp.app.AgentGroup
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.agentGroup
import no.pradhan.agentview.nativeapp.app.countChat
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.chat.composer.AttachButton
import no.pradhan.agentview.nativeapp.chat.composer.appendWord
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceButton
import no.pradhan.agentview.nativeapp.codex.AskConfirm
import no.pradhan.agentview.nativeapp.codex.CheckCircle
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DEFAULT_RECIPES
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.NOON
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.STALE_DAYS
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.chatName
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.goalTitle
import no.pradhan.agentview.nativeapp.codex.guessProfile
import no.pradhan.agentview.nativeapp.codex.ideaTitle
import no.pradhan.agentview.nativeapp.codex.ideasShown
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.canRunNow
import no.pradhan.agentview.nativeapp.codex.jobs.runJobNow
import no.pradhan.agentview.nativeapp.codex.matchRecipes
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.countdown
import no.pradhan.agentview.nativeapp.codex.meetings.followUpText
import no.pradhan.agentview.nativeapp.codex.meetings.isLive
import no.pradhan.agentview.nativeapp.codex.meetings.isSolo
import no.pradhan.agentview.nativeapp.codex.meetings.joinMinutes
import no.pradhan.agentview.nativeapp.codex.meetings.meetingMeta
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overdue
import no.pradhan.agentview.nativeapp.codex.pickIdeas
import no.pradhan.agentview.nativeapp.codex.prepText
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.replyTo
import no.pradhan.agentview.nativeapp.codex.sheets.dismissNeed
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.taskMetaParts
import no.pradhan.agentview.nativeapp.codex.tasks.PlanSlot
import no.pradhan.agentview.nativeapp.codex.tasks.PlanTask
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.codex.tasks.hasOpenTasks
import no.pradhan.agentview.nativeapp.codex.tasks.planToday
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.wiki.agoText
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalCardGroups
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.select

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
                placeholder = if (uploading > 0) "Uploading image…" else "Ask Codex about your day, or / for recipes",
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
    val profile: String?,
    val s: Split,
    val mt: Meetings,
    val needs: List<Need>,
    val queue: List<Row>,
    val today: Today,
    val risk: Map<String, String>
)

@Composable
private fun rememberOverviewData(hub: Hub, st: CodexState, profile: String?, now: Long): OverviewData {
    val s = remember(st.items, profile, now / MINUTE_MS) { split(st.items, profile, now) }
    val mt = remember(st.meetings, profile, now / MINUTE_MS) { meetingsOf(st.meetings, profile, now) }
    val needsView by hub.needed.collectAsStateWithLifecycle()
    val needs = needsView.list
    val today = remember(s, mt, st.meetings) {
        overviewToday(s, listOfNotNull(mt.next).filter { it !in mt.today } + mt.today, now, st.meetings)
    }
    val risk = remember(s, st.meetings, profile) { riskNotes(s, st.meetings, profile, now) }
    return OverviewData(profile, s, mt, needs, needsView.queue, today, risk)
}

@Composable
fun OverviewPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    onOpen: (Row) -> Unit,
    onNeeds: () -> Unit,
    onGoals: () -> Unit,
    onTasks: (String?) -> Unit,
    onAdd: () -> Unit,
    onMeeting: (Row) -> Unit,
    onJob: (Row) -> Unit,
    onNotes: (Row) -> Unit
) {
    val d = rememberOverviewData(hub, st, profile, now)
    val goals = remember(st.items, profile, now / MINUTE_MS) { goalsOf(st.items, now, profile) }
    val free = remember(st.meetings, profile, now / MINUTE_MS) {
        weekFreeMinutes(timedMeetings(st.meetings, profile).map { it.startsAt!! to it.endsAt!! }, now)
    }
    var plan by remember { mutableStateOf<List<PlanSlot>?>(null) }
    val live by hub.store.state.select { it.live }
    val seen by hub.workspace.select { it.seen }
    val shown by hub.store.state.select { it.shownId }
    val groups = remember(live, seen, shown) { agentGroups(live, seen, shown) }
    val failedCalendars = remember(st.scans) { failedCalendars(st.scans) }
    CompositionLocalProvider(LocalCardGroups provides true) {
        LazyColumn(Modifier.fillMaxSize()) {
            if (failedCalendars.isNotEmpty()) {
                item(key = "failed-calendars") {
                    Group {
                        failedCalendars.forEachIndexed { i, h ->
                            if (i > 0) Hairline()
                            ListRow(
                                calendarFailText(h, failedCalendars.size),
                                h.ok?.let {
                                    "Last synced ${clock(it)}"
                                } ?: "Never synced",
                                trailing = if (hub.readOnly) {
                                    null
                                } else {
                                    (
                                        {
                                            Button(
                                                "Reconnect",
                                                { hub.openConnectors(calendarAccount(h)) {} },
                                                size = ButtonSize.Sm
                                            )
                                        }
                                        )
                                }
                            )
                        }
                    }
                }
            }
            item(key = "up-next") {
                UpNextSection(hub, st, d, now, actions, replies, onOpen, onAdd, onMeeting, onNotes, onNeeds, onJob)
            }
            agentSections(groups) { hub.link.value = DeepLink(chat = it) }
            if (d.today.entries.isNotEmpty()) todaySection(d, now, actions, onOpen, onMeeting, onTasks)
            morningSection(hub, st, profile, now, onOpen)
            if (ideasShown(d.s)) ideasSection(hub, st, d, now)
            planDaySection(d, plan, { plan = it }, now, actions)
            if (goals.isNotEmpty()) goalsSection(st, profile, goals, free, onGoals)
            item(
                key = "end"
            ) { androidx.compose.foundation.layout.Spacer(Modifier.padding(bottom = Tokens.fab + Tokens.sp20)) }
        }
    }
}

@Composable
private fun UpNextSection(
    hub: Hub,
    st: CodexState,
    d: OverviewData,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    onOpen: (Row) -> Unit,
    onAdd: () -> Unit,
    onMeeting: (Row) -> Unit,
    onNotes: (Row) -> Unit,
    onNeeds: () -> Unit,
    onJob: (Row) -> Unit
) {
    val mt = d.mt
    val task = d.today.upNextTask
    val nextHint = {
        val none = if (d.today.todo.isNotEmpty() || task != null) "Nothing timed left today" else "Nothing today"
        overviewNextText(none, d.s.later.filter { it.at != null }.minByOrNull { it.at!! }, mt.nextLater, now)
    }
    val asks = d.queue.associateBy { "ask:${it.key}" }
    // One ask's confirm block open at a time; only its Send posts, through the sheet's ReplyOps.send.
    var confirm by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val close = {
        confirm = null
        error = ""
    }
    BackHandler(enabled = confirm != null && !busy) { close() }
    val ask = AskState(confirm, busy, error, {
        confirm = it
        error = ""
    }, close) { row ->
        busy = true
        error = ""
        replies.send(row, row.draft ?: "", false) { ok, failure ->
            busy = false
            if (ok) close() else error = failure ?: ""
        }
    }
    val (rows, count) = upNextRows(
        d.needs.map {
            it.keys[0] to needKind(it)
        },
        asks.keys.toList(),
        UpNextPick(
            mt.next?.key,
            task?.key,
            if (d.today.taskFirst) "task" else "meeting"
        ),
        needsCap(LocalConfiguration.current.screenWidthDp)
    )
    if (rows.isNotEmpty()) {
        SectionHeader("Up next", count.takeIf { it > 0 }?.toString())
        Group {
            rows.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                when (r.kind) {
                    "need" -> NeedRow(hub, d, r.key!!, asks, ask, now, actions, onOpen, onNeeds, onMeeting, onJob)
                    "more" -> ListRow(
                        AnnotatedString("${r.count} more", SpanStyle(color = av.accent)),
                        onClick = onNeeds
                    )
                    "meeting" -> mt.next?.let { m ->
                        val prep: () -> Unit = { hub.askCodex(askIn(st, prepText(m), m.profile), m.profile) }
                        MeetingRow(
                            m,
                            now,
                            upNext = true,
                            onPrep = prep.takeIf { !hub.readOnly },
                            onNotes = { onNotes(m) }
                        ) { onMeeting(m) }
                    }
                    else -> task?.let {
                        if (it.at == null) {
                            ListRow(
                                shownTitle(it),
                                listOf(
                                    "No date",
                                    taskMetaParts(it, LocalMeetingTitles.current).origin
                                ).filter { o -> o.isNotEmpty() }.joinToString(" · "),
                                leading = {
                                    CheckCircle(false, "Mark ${shownTitle(it)} done") { actions.done(it) }
                                },
                                onClick = { onOpen(it) },
                                trailing = {
                                    Button(
                                        "Do today",
                                        { actions.doToday(it) },
                                        variant = ButtonVariant.Tinted,
                                        size = ButtonSize.Sm
                                    )
                                }
                            )
                        } else {
                            ListRow(shownTitle(it), clock(it.at!!), onClick = {
                                onOpen(it)
                            }, trailing = {
                                Button(
                                    "Done",
                                    { actions.done(it) },
                                    variant = ButtonVariant.Tinted,
                                    size = ButtonSize.Sm
                                )
                            })
                        }
                    }
                }
            }
        }
        if ((mt.next == null && task == null) || (
                task != null && task.at == null && mt.next == null && d.today.todo.any {
                    it.at != null
                }
                )
        ) {
            Text(
                nextHint(),
                Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp3),
                style = Type.footnote,
                color = av.fgMuted
            )
        }
    } else {
        val title = nextHint()
        if (hasOpenTasks(st.items, d.profile)) {
            EmptyState(title, icon = "pass")
        } else {
            EmptyState(
                title,
                icon = "pass"
            ) { Button("New task", onAdd, variant = ButtonVariant.Filled, size = ButtonSize.Sm) }
        }
    }
}

// One Needs you row in Up next, with the sheet row's title and meta and the inline action needAction names.
@Composable
private fun NeedRow(
    hub: Hub,
    d: OverviewData,
    k: String,
    asks: Map<String, Row>,
    c: AskState,
    now: Long,
    actions: TaskActions,
    onOpen: (Row) -> Unit,
    onNeeds: () -> Unit,
    onMeeting: (Row) -> Unit,
    onJob: (Row) -> Unit
) {
    val uri = LocalUriHandler.current
    val copyText = rememberCopyText()
    val ask = asks[k]
    if (ask != null) {
        val send = askAction(ask.source, ask.draft, ask.tags) == "send"
        val open = send && c.key == k
        ListRow(
            shownTitle(ask),
            listOfNotNull(replyTo(ask), agoShort(ask.statusTime, now)).joinToString(" · "),
            lines = 1,
            metaLines = 1,
            onClick = {
                onOpen(ask)
            },
            trailing = if (send && !open) {
                (
                    {
                        Button(
                            "Send",
                            { c.open(k) },
                            variant = ButtonVariant.Plain,
                            size = ButtonSize.Sm,
                            enabled = !c.busy
                        )
                    }
                    )
            } else {
                null
            }
        )
        if (open) AskConfirm(ask, c.busy, c.error, c.cancel) { c.send(ask) }
    } else {
        when (val n = d.needs.first { it.keys[0] == k }) {
            is Need.JustEnded -> ListRow(
                meetingTitle(n.meeting),
                "Just ended · ${plural(n.actions.size, "action")} for you",
                onClick = { onMeeting(n.meeting) },
                trailing = needButton("Copy follow-up", n) {
                    copyText(followUpText(n.meeting, n.actions), "Follow-up")
                }
            )
            is Need.FailedJobRow -> ListRow(
                "${jobName(n.job)} failed",
                listOfNotNull(
                    firstLine(n.run.str("output")).ifEmpty {
                        null
                    },
                    n.run.long("finished_at")?.let {
                        agoText(it, now)
                    }
                ).joinToString(" · "),
                lines = 1,
                metaLines = 1,
                onClick = { onJob(n.job) },
                trailing = needButton(
                    "Run again",
                    n,
                    canRunNow(n.job, listOf(n.run), now)
                ) { runJobNow(hub, actions, n.job) }
            )
            is Need.StaleAsks -> ListRow(
                "${plural(n.count, "ask")} older than $STALE_DAYS days",
                "oldest ${agoShort(n.oldest, now)}",
                onClick = onNeeds
            )
            is Need.Wiki -> ListRow(
                "${n.count} wiki ${if (n.count == 1) "claim waits" else "claims wait"} for you",
                "Review all",
                onClick = onNeeds
            )
            is Need.Slack -> ListRow(
                n.bullet.title,
                "Slack" + (
                    n.bullet.why.takeIf {
                        it.isNotEmpty()
                    }?.let {
                        " · $it"
                    } ?: ""
                    ),
                lines = 1,
                metaLines = 1,
                onClick = { safeHref(n.bullet.url)?.let { uri.openUri(it) } ?: onNeeds() }
            )
            is Need.Dm -> ListRow(
                chatName(n.chat),
                listOfNotNull(
                    "DM",
                    n.chat.long("last_at")?.let {
                        agoText(it, now)
                    },
                    n.chat.str("summary")?.ifEmpty {
                        null
                    }
                ).joinToString(" · "),
                lines = 1,
                metaLines = 1,
                onClick = {
                    safeHref(n.chat.str("url"))?.let { uri.openUri(it) } ?: onNeeds()
                },
                trailing = needButton("Dismiss", n, !hub.readOnly) { dismissNeed(hub, actions, n) }
            )
        }
    }
}

private class AskState(
    val key: String?,
    val busy: Boolean,
    val error: String,
    val open: (String) -> Unit,
    val cancel: () -> Unit,
    val send: (Row) -> Unit
)

// web needButton: the sheet row's main action as a small plain button, only for the kind needAction names.
private fun needButton(
    label: String,
    n: Need,
    enabled: Boolean = true,
    run: () -> Unit
): (@Composable RowScope.() -> Unit)? =
    if (needAction(needKind(n)) == null) {
        null
    } else {
        (
            {
                Button(label, run, variant = ButtonVariant.Plain, size = ButtonSize.Sm, enabled = enabled)
            }
            )
    }

private fun needKind(n: Need) = when (n) { is Need.JustEnded -> "justEnded"
    is Need.FailedJobRow -> "failedJob"
    is Need.StaleAsks -> "staleAsks"
    is Need.Wiki -> "wiki"
    is Need.Slack -> "slack"
    is Need.Dm -> "dm" }

// Today's briefs in one folding Morning brief section: a live headline, the stored text as a muted "At HH:MM" line,
// then one "Topic: status" line each without ended meetings and done tasks; Close hides one for the day.
private fun LazyListScope.morningSection(hub: Hub, st: CodexState, profile: String?, now: Long, onOpen: (Row) -> Unit) {
    item(key = "morning") {
        var hidden by remember { mutableStateOf(hub.prefs.getStringSet(MORNING_HIDDEN, emptySet()).orEmpty()) }
        var choice by remember { mutableStateOf(hub.prefs.getString(MORNING_OPEN, null)) }
        val all = remember(st.briefs, profile, now / MINUTE_MS) { morningBriefs(st.briefs, profile, now) }
        val rows = remember(all) { all.associate { it.key to parseMorningRows(it.str("rows")) } }
        val shown = all.filter { it.key !in hidden }
        if (shown.isEmpty()) return@item
        val day = dayStart(now)
        val open = morningOpen(now, morningChoice(choice, day))
        SectionHeader("Morning brief", count = "${shown.size}", open = open, onToggle = {
            choice = morningChoiceText(day, !open)
            hub.prefs.edit().putString(MORNING_OPEN, choice).apply()
        })
        if (open) {
            for (b in shown) {
                val live = liveMorning(
                    rows[b.key].orEmpty(),
                    st.items.filter { it.profile == b.profile }.map { LiveItem(it.id, it.status, it.deleted) },
                    st.meetings.filter { it.profile == b.profile }.map {
                        LiveMeeting(
                            it.id,
                            it.startsAt,
                            it.endsAt,
                            it.deleted
                        )
                    },
                    now,
                )
                Group {
                    Column(
                        Modifier.padding(start = Tokens.sp8, end = Tokens.sp2, top = Tokens.sp2, bottom = Tokens.sp6)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            val where = if (b.profile == "work") "Work" else "Personal"
                            Text(
                                (if (profile == null) "$where · " else "") + live.headline,
                                style = Type.headline,
                                color = av.fg,
                                modifier = Modifier.weight(1f)
                            )
                            IconBtn("close", "Close brief", {
                                hidden = morningBriefs(st.briefs, null, now).map { it.key }.filter { it in hidden }
                                    .toSet() + b.key
                                hub.prefs.edit().putStringSet(MORNING_HIDDEN, hidden).apply()
                            })
                        }
                        b.text?.takeIf {
                            it.isNotEmpty()
                        }?.let { t ->
                            Text(
                                (
                                    b.long("to_at")?.let {
                                        "At ${clock(it)}: "
                                    } ?: ""
                                    ) + t,
                                style = Type.footnote,
                                color = av.fgMuted,
                                modifier = Modifier.padding(
                                    end = Tokens.sp6,
                                    top = Tokens.sp1
                                )
                            )
                        }
                        for (l in morningLines(live.rows)) Text(
                            buildAnnotatedString {
                                withStyle(
                                    SpanStyle(color = av.fg, fontWeight = FontWeight.SemiBold)
                                ) { append("${l.label}: ") }
                                append(l.text)
                            },
                            style = Type.subheadline,
                            color = av.fgMuted,
                            modifier = Modifier.padding(end = Tokens.sp6, top = Tokens.sp1),
                        )
                        for ((section, label) in TASK_SECTIONS) {
                            val list = taskRows(live.rows, section)
                            if (list.isNotEmpty()) {
                                Text(
                                    "$label:",
                                    style = Type.subheadline,
                                    color = av.fg,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(top = Tokens.sp1)
                                )
                            }
                            for (c in list) {
                                val task = st.items.firstOrNull { it.profile == b.profile && it.id == c.item }
                                Text(
                                    buildAnnotatedString {
                                        withStyle(SpanStyle(color = if (task != null) av.accent else av.fg)) {
                                            append(c.title)
                                        }
                                        if (c.meta.isNotEmpty()) append(" (${c.meta})")
                                    },
                                    style = Type.subheadline,
                                    color = av.fgMuted,
                                    modifier = Modifier.fillMaxWidth().then(
                                        if (task != null) {
                                            Modifier.clickable {
                                                onOpen(task)
                                            }
                                        } else {
                                            Modifier
                                        }
                                    ).padding(end = Tokens.sp6, top = Tokens.sp2, bottom = Tokens.sp1),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private const val MORNING_HIDDEN = "morning:hidden"
private const val MORNING_OPEN = "morning:open"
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
        SectionHeader("Ideas")
        Group {
            ideas.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                val due = r.at
                val meta = when { due == null -> "No due date"
                    due < now -> "Overdue · was due ${whenText(due, now)}"
                    else -> "Due ${whenText(due, now)}" }
                ListRow(ideaTitle(shownTitle(r)), meta, leading = {
                    AvIcon("lightbulb", null, Tokens.iconMd, tint = av.fgMuted)
                }, onClick = { start(r) }, trailing = {
                    if (!hub.readOnly) {
                        Button(
                            "Start",
                            { start(r) },
                            variant = ButtonVariant.Tinted,
                            size = ButtonSize.Sm
                        )
                    }
                    IconBtn("close", "Not now", {
                        hidden = (hidden - r.key + r.key).takeLast(IDEAS_HIDDEN_KEPT)
                        hub.prefs.edit().putString(IDEAS_HIDDEN, hidden.joinToString("\n")).apply()
                    })
                })
            }
        }
    }
}

// Live chats in Duet's groups, in AgentGroup order; the chat on screen is left out.
fun agentGroups(live: List<LiveChat>, seen: Map<String, Long>, viewing: String = "") =
    live.filter {
        it.id != viewing
    }.mapNotNull { c ->
        agentGroup(countChat(c, seen))?.let {
            it to c
        }
    }.groupBy({ it.first }, { it.second }).toSortedMap().toList()

private fun LazyListScope.agentSections(groups: List<Pair<AgentGroup, List<LiveChat>>>, onOpen: (String) -> Unit) {
    for ((g, chats) in groups) {
        item(key = "agents:${g.name}") { SectionHeader(g.label, count = "${chats.size}") }
        item(key = "agents:${g.name}:rows") {
            val tone = when (g) { AgentGroup.Input -> av.warn
                AgentGroup.Working -> av.accentText
                AgentGroup.Review -> av.ok }
            Group {
                chats.forEachIndexed { i, c ->
                    if (i > 0) Hairline()
                    val detail = if (g == AgentGroup.Input) {
                        "Waiting for you"
                    } else {
                        c.status.ifBlank {
                            if (g == AgentGroup.Working) "Working" else "Finished"
                        }
                    }
                    val meta = buildAnnotatedString {
                        withStyle(SpanStyle(color = tone, fontWeight = FontWeight.SemiBold)) { append(g.label) }
                        append(" · $detail · ${folderName(c.cwd)}")
                    }
                    ListRow(c.title.ifBlank { UNTITLED }, meta, onClick = { onOpen(c.id) })
                }
            }
        }
    }
}

private fun LazyListScope.todaySection(d: OverviewData, now: Long, actions: TaskActions, onOpen: (Row) -> Unit, onMeeting: (Row) -> Unit, onTasks: (String?) -> Unit) {
    val entries = d.today.entries
    val done = todayDone(d.s, now)
    val folded = entries.firstOrNull { it.kind == "fold" }?.keys?.mapNotNull { d.today.rows[it] }
    item(key = "today") {
        SectionHeader(
            "Today",
            action = if (done == null && folded == null) {
                null
            } else {
                (
                    {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (folded != null) {
                                Button("Move ${folded.size} overdue to today", {
                                    actions.moveToToday(folded)
                                }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                            }
                            if (done != null) Badge(done, BadgeTone.Quiet)
                        }
                    }
                    )
            }
        )
    }
    item(key = "today:rows") {
        Group {
            entries.forEachIndexed { i, x ->
                if (i > 0) Hairline()
                val row = x.key?.let { d.today.rows[it] }
                when {
                    x.kind == "fold" -> OverdueFoldRow(x.keys.size) { onTasks(null) }
                    x.kind == "more" -> ListRow(
                        "${x.count} more in Tasks",
                        trailing = { Chevron() },
                        onClick = { onTasks(null) }
                    )
                    x.kind == "undated" -> ListRow(
                        "${x.count} without a date",
                        trailing = { Chevron() },
                        onClick = { onTasks("nodate") }
                    )
                    x.kind == "unassigned" -> ListRow(
                        "${x.count} from recent meetings",
                        "Take or drop in Tasks",
                        trailing = { Chevron() },
                        onClick = { onTasks("unassigned") }
                    )
                    row == null -> {}
                    x.kind == "meeting" -> MeetingRow(row, now, upNext = false) { onMeeting(row) }
                    else -> TaskRowView(
                        row,
                        now,
                        actions,
                        today = TodayRowText(
                            x.kind == "late",
                            d.risk[row.key]
                        ),
                        onOpen = {
                            onOpen(row)
                        }
                    )
                }
            }
        }
    }
}

// Proposes slots for today's estimated tasks in the free work gaps; Accept sets each task's due time, with one undo.
private fun LazyListScope.planDaySection(
    d: OverviewData,
    plan: List<PlanSlot>?,
    onPlan: (List<PlanSlot>?) -> Unit,
    now: Long,
    actions: TaskActions
) {
    val tasks = listOfNotNull(d.today.upNextTask) + d.today.todo
    val plans = { tasks.map { PlanTask(it, it.at, hasTime(it.at)) } }
    fun accept(slots: List<PlanSlot>) {
        for (x in slots) actions.edit(x.task.row, mapOf("at" to x.span.first))
        onPlan(plan?.filter { it !in slots }?.takeIf { it.isNotEmpty() })
        actions.undoable("Planned ${plural(slots.size, "task")}") {
            slots.forEach { actions.edit(it.task.row, mapOf("at" to it.task.row.at)) }
        }
    }
    if (plan == null) {
        // The offer shows in the morning only (web PlanDay).
        val hour = java.util.Calendar.getInstance().apply { timeInMillis = now }.get(java.util.Calendar.HOUR_OF_DAY)
        if (hour >= NOON) return
        if (tasks.none { !hasTime(it.at) && estimateMinutes(shownTitle(it)) != null }) return
        item(key = "plan:button") {
            Button("Plan my day", {
                val busy = d.mt.today.filter {
                    it.endsAt != null && it.endsAt!! > it.startsAt!! && it.endsAt!! - it.startsAt!! < ALL_DAY_MS
                }.map { it.startsAt!! to it.endsAt!! }
                val slots = planToday(plans(), busy, now)
                if (slots.isNotEmpty()) onPlan(slots) else actions.say("No estimated task fits the free time today")
            }, Modifier.padding(start = Tokens.listPad), variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        }
        return
    }
    item(key = "plan") {
        SectionHeader("Plan my day", action = {
            Button("Close", { onPlan(null) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
        })
    }
    item(key = "plan:rows") {
        Group {
            plan.sortedBy { it.span.first }.forEachIndexed { i, x ->
                if (i > 0) Hairline()
                ListRow(shownTitle(x.task.row), "${clock(x.span.first)} - ${clock(x.span.second)}", trailing = {
                    Button("Accept", { accept(listOf(x)) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                })
            }
        }
        Button("Accept all", {
            accept(plan)
        }, Modifier.padding(start = Tokens.listPad), variant = ButtonVariant.Filled, size = ButtonSize.Sm)
    }
}

private fun LazyListScope.goalsSection(st: CodexState, profile: String?, goals: List<Row>, free: Long, onGoals: () -> Unit) {
    // One goal shows itself; several fold into one row that opens the week's goals (web GoalsBlock).
    item(key = "goals") {
        val meta = remember(st.items, goals, free, profile) {
            if (goals.size > 1) {
                goalsLine(
                    goals.map { g ->
                        goalProgress(st.items, g).let {
                            GoalTally(it.done, it.total, goalAtRisk(st.items, g, free))
                        }
                    }
                )
            } else {
                goals[0].let { g ->
                    val p = goalProgress(st.items, g)
                    listOfNotNull(
                        "At risk".takeIf {
                            goalAtRisk(st.items, g, free)
                        },
                        if (p.total > 0) "${p.done}/${p.total} done" else "No tasks yet",
                        if (p.total == 0) {
                            null
                        } else if (p.done == p.total) {
                            "All done"
                        } else {
                            "Next: ${goalNext(
                                st.items,
                                g
                            )}"
                        }
                    ).joinToString(" · ")
                }
            }
        }
        Group {
            ListRow(
                if (goals.size > 1) {
                    "Goals this week"
                } else {
                    goalTitle(
                        goals[0]
                    )
                },
                meta,
                onClick = onGoals,
                trailing = {
                    Chevron()
                }
            )
        }
    }
}

// The Up next meeting has Prep (null in read-only mode), Open calendar and Notes in its More menu; a Today meeting
// about to start has Join.
@Composable
private fun MeetingRow(
    m: Row,
    now: Long,
    upNext: Boolean,
    onPrep: (() -> Unit)? = null,
    onNotes: (() -> Unit)? = null,
    onClick: () -> Unit
) {
    val live = isLive(m, now)
    val soon = joinMinutes(m, now)
    val link = safeHref(m.str("calendar_url"))
    val uri = LocalUriHandler.current
    val meta = if (upNext) {
        listOfNotNull(
            countdown(m, now),
            meetingMeta(m, now)
        ).joinToString(" · ")
    } else if (soon != null) "Starts in $soon min" else clock(m.startsAt!!)
    ListRow(meetingTitle(m), meta, onClick = onClick, trailing = {
        if (live) Badge("Live", BadgeTone.Running)
        if (upNext) {
            MoreButton { close ->
                if (onPrep != null && !isSolo(m)) {
                    MenuItem("Prep", "sparkle", {
                        close()
                        onPrep()
                    })
                }
                if (link != null && m.id.startsWith("cal:")) {
                    MenuItem("Open calendar", "calendar", {
                        close()
                        uri.openUri(link)
                    })
                }
                if (onNotes != null) {
                    MenuItem("Notes", "edit", {
                        close()
                        onNotes()
                    })
                }
            }
        } else if (!live && link != null && soon != null) {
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
