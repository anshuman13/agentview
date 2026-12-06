package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.STALE_DAYS
import no.pradhan.agentview.nativeapp.codex.TaskMetaParts
import no.pradhan.agentview.nativeapp.codex.attends
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.dueText
import no.pradhan.agentview.nativeapp.codex.hitSnippet
import no.pradhan.agentview.nativeapp.codex.hitState
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.failedJobs
import no.pradhan.agentview.nativeapp.codex.jobs.jobsOf
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.codex.meetings.isBlock
import no.pradhan.agentview.nativeapp.codex.overdue
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.parseQuery
import no.pradhan.agentview.nativeapp.codex.replyQueue
import no.pradhan.agentview.nativeapp.codex.searchMarks
import no.pradhan.agentview.nativeapp.codex.searchMeetings
import no.pradhan.agentview.nativeapp.codex.searchWikiJobs
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.staleAsks
import no.pradhan.agentview.nativeapp.codex.taskSearchRows
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.dueToday
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.ranked
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.unassignedRowGroups
import no.pradhan.agentview.nativeapp.codex.uniqueEvents
import no.pradhan.agentview.nativeapp.codex.weekStart
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.wiki.proposals
import no.pradhan.agentview.nativeapp.codex.wiki.searchWiki
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// The pieces of the Codex Overview (web/src/hub Overview.tsx, split.ts, NeedsYou.tsx, data/meetings.ts, data/goals.ts).

// The hub's scan health from a sync reply (web ScanHealth).
@Serializable class SyncScan(
    val scan: String = "",
    val ok: Long? = null,
    val error: String? = null,
    val failed: Long? = null,
    val stalled: Long? = null,
    val missing: Boolean = false
)

// The hub's scans and jobs held at a Claude usage limit from a sync reply (web Paused).
@Serializable class SyncPaused(val scan: String = "", val until: Long = 0)

// web/src/hub/nav.tsx scanText: a scan that failed at least as recently as it succeeded, or has stalled since its
// last success.
val SyncScan.bad get() = !missing && ((error != null && (failed ?: 0) >= (ok ?: 0)) || ((stalled ?: 0) > (ok ?: 0)))

fun failedCalendars(scans: List<SyncScan>) = scans.filter { it.scan.startsWith("calendar:") && it.bad }

// The banner title of a calendar scan, naming the account when two fail.
// The Claude account whose claude.ai connectors hold the calendar (web CalendarSyncBanner ACCOUNT_OF).
fun calendarAccount(scan: SyncScan) = if (scan.scan == "calendar:personal") "main" else "alt"
fun calendarFailText(
    scan: SyncScan,
    count: Int
) = "Calendar sync failed" + if (scan.scan == "calendar:personal") " (personal)" else if (count > 1) " (work)" else ""

// Meetings with a start time, in the profile, not focus blocks, in the pieces the Overview shows.
class Meetings(val next: Row?, val today: List<Row>, val nextLater: Row?)

fun meetingsOf(meetings: List<Row>, profile: String?, now: Long): Meetings {
    // An event on both the work and personal calendars, or copied with another id, shows once.
    val all = uniqueEvents(
        meetings.filter {
            !it.deleted && it.startsAt != null && matchesProfile(profile, it) && !isBlock(it)
        }
    )
    val endOfDay = dayEnd(now)
    val ahead = all.filter { (it.endsAt ?: it.startsAt!!) > now }.sortedBy { it.startsAt }
    val todayAhead = ahead.filter { it.startsAt!! < endOfDay }
    val next = todayAhead.firstOrNull()
    val start = dayStart(now)
    return Meetings(
        next,
        all.filter { it.startsAt!! >= start && it.startsAt!! < endOfDay }.sortedBy { it.startsAt },
        todayAhead.firstOrNull { it != next && it.startsAt!! > now } ?: ahead.firstOrNull { it.startsAt!! >= endOfDay },
    )
}

// The Overview's "Nothing today. Next:" hint: the earlier of the next dated task and the next meeting, a meeting by its
// clock time.
fun overviewNextText(none: String, later: Row?, meeting: Row?, now: Long) = when {
    later != null && (meeting == null || later.at!! < meeting.startsAt!!) -> "$none. Next: ${whenText(
        later.at!!,
        now
    )} ${shownTitle(later)}"
    meeting != null -> "$none. Next: ${whenText(meeting.startsAt!!, now, clockOnly = true)} ${meetingTitle(meeting)}"
    else -> none
}

fun actionsOf(items: List<Row>, m: Row) = items.filter {
    !it.deleted && it.meetingId == m.id && it.profile == m.profile
}

const val NEEDS_CAP = 5
const val JUST_ENDED_MS = 2 * 3_600_000L

sealed class Need(val keys: List<String>, val marks: List<String> = emptyList()) {
    class Slack(val bullet: Bullet, val brief: Row) : Need(
        listOf(
            bullet.url?.let {
                "url:$it"
            } ?: "slack:${bullet.title}"
        )
    ) { val profile get() = brief.profile }
    class Dm(val chat: Row) : Need(listOf("chat:${chat.key}") + listOfNotNull(chat.str("url")?.let { "url:$it" }))
    class FailedJobRow(val job: Row, val run: Row) : Need(listOf("job:${job.key}"))
    class JustEnded(val meeting: Row, val actions: List<Row>) : Need(listOf("meeting:${meeting.key}"))
    class StaleAsks(val count: Int, val oldest: Long) : Need(listOf("stale-asks"))
    class Wiki(val count: Int) : Need(listOf("wiki-claims"))
}

// web needsYou.ts groupNeeds: Asks first (stale asks, DMs, Slack bullets, failed jobs, wiki claims), then one row per
// just-ended meeting with open actions.
fun groupNeeds(needs: List<Need>) = listOf(
    "Asks" to needs.filter {
        it !is Need.JustEnded
    },
    "Meetings" to needs.filter { it is Need.JustEnded }
).filter { it.second.isNotEmpty() }

// Dismissed bullets are stored on the brief row, so every device hides them.
fun dismissedOf(brief: Row) = dismissedKeys(brief.str("dismissed"))

// shared/chat/dismissed.ts: one line per dismissal ("+key\tat") or undo ("-key\tat"), merged as a set; the latest line
// per key decides.
private const val DISMISSED_KEEP = 100

private class DismissLine(val key: String, val on: Boolean, val at: Long, val raw: String)

private fun dismissLines(v: String?) = v.orEmpty().split("\n").filter { it.isNotEmpty() }.map { raw ->
    val tab = raw.lastIndexOf('\t')
    if ((raw[0] != '+' && raw[0] != '-') || tab < 0) {
        DismissLine(raw, true, 0, raw)
    } else {
        DismissLine(raw.substring(1, tab), raw[0] == '+', raw.substring(tab + 1).toLongOrNull() ?: 0, raw)
    }
}

fun dismissedKeys(v: String?): List<String> {
    val latest = LinkedHashMap<String, DismissLine>()
    for (l in dismissLines(v)) if ((latest[l.key]?.at ?: -1) <= l.at) latest[l.key] = l
    return latest.values.filter { it.on }.map { it.key }
}

fun mergeDismissed(a: String?, b: String?): String? {
    val all = LinkedHashMap<String, DismissLine>()
    for (l in dismissLines(a) + dismissLines(b)) all[l.raw] = l
    return all.values.sortedBy { it.at }.takeLast(DISMISSED_KEEP).joinToString("\n") { it.raw }.ifEmpty { null }
}

fun withDismissal(v: String?, key: String, on: Boolean, at: Long) = mergeDismissed(
    v,
    "${if (on) "+" else "-"}$key\t$at"
)

// web needsYou.ts untracked: a Slack summary bullet whose link is the source of a live item of that profile is already
// tracked in Tasks.
fun untracked(bullets: List<Bullet>, items: List<Row>, profile: String): List<Bullet> {
    val tracked = items.filter { !it.deleted && it.profile == profile }.mapNotNull { it.str("source_url") }.toSet()
    return bullets.filter { it.url == null || it.url !in tracked }
}

fun needsYou(
    items: List<Row>,
    meetings: List<Row>,
    chats: List<Row>,
    profile: String?,
    now: Long,
    facts: List<Row> = emptyList(),
    briefs: List<Row> = emptyList(),
    jobs: List<Row> = emptyList(),
    runs: List<Row> = emptyList(),
    s: Split = split(
        items,
        profile,
        now
    )
): List<Need> {
    val mt = meetingsOf(meetings, profile, now)
    val ended = mt.today.filter { it.endsAt != null && it.endsAt!! <= now && now - it.endsAt!! < JUST_ENDED_MS }
    val dms = chats.filter {
        !it.deleted && it.str("kind") == "dm" && it.long("waiting") == 1L && matchesProfile(profile, it)
    }.sortedByDescending { it.long("last_at") ?: 0L }
    // A Slack summary older than the stale-ask age is out of date; its bullets are not shown.
    val brief = briefs.filter {
        !it.deleted && it.str("kind") == "slack" && matchesProfile(profile, it) &&
            now - (it.long("to_at") ?: 0L) <= STALE_DAYS * DAY_MS
    }.maxByOrNull { it.long("to_at") ?: 0L }
    val bullets = brief?.str("text")?.let(::briefBullets)?.filter {
        it.key !in dismissedOf(brief)
    }?.let { untracked(it, items, brief.profile) } ?: emptyList()
    val old = staleAsks(replyQueue(s.asks, null, now), now)
    val claims = proposals(facts.filter { matchesProfile(profile, it) }).size
    val groups = listOf<List<Need>>(
        if (old.isNotEmpty()) listOf(Need.StaleAsks(old.size, old.minOf { it.statusTime })) else emptyList(),
        dms.map { Need.Dm(it) },
        bullets.map { Need.Slack(it, brief!!) },
        failedJobs(jobs.filter { matchesProfile(profile, it) }, runs, now).map { Need.FailedJobRow(it.job, it.run) },
        ended.mapNotNull { m ->
            actionsOf(items, m).filter {
                it.status == "open"
            }.takeIf { it.isNotEmpty() }?.let { Need.JustEnded(m, it) }
        },
        if (claims > 0) listOf(Need.Wiki(claims)) else emptyList(),
    )
    val seen = HashSet<String>()
    return groups.flatten().filter { n ->
        if (n.keys.any { it in seen }) {
            false
        } else {
            seen.addAll(n.keys + n.marks)
            true
        }
    }
}

fun needsList(st: CodexState, profile: String?, now: Long) =
    needsYou(st.items, st.meetings, st.chats, profile, now, st.facts, st.briefs, st.jobs, st.runs)

class NeedsView(val list: List<Need>, val queue: List<Row>) { val total get() = list.size + queue.size }

fun needsView(st: CodexState, profile: String?, now: Long): NeedsView {
    val s = split(st.items, profile, now)
    return NeedsView(
        needsYou(st.items, st.meetings, st.chats, profile, now, st.facts, st.briefs, st.jobs, st.runs, s),
        replyQueue(s.asks, profile, now)
    )
}

fun doneCount(done: Int, open: Int) = if (done > 0) "$done of ${done + open} done" else null

// web todayDone: the "N of M done" badge Overview Today and the Tasks Today header share; undated tasks do not count.
fun todayDone(s: Split, now: Long) = doneCount(
    s.doneToday.count {
        it.status == "done"
    },
    (dueToday(s, now) + s.overdue).filter { it.status == "open" && it.at != null }.distinctBy { it.key }.size
)

// Up next and the Today list for the Overview from upNext and todayRows (shared/workspace/overview.ts), with each
// entry's row by key; allMeetings match the unassigned rows, of which only those from recent meetings are counted.
class Today(
    val upNextTask: Row?,
    val todo: List<Row>,
    val taskFirst: Boolean,
    val entries: List<TodayEntry>,
    val rows: Map<String, Row>
)

fun overviewToday(s: Split, meetings: List<Row>, now: Long, allMeetings: List<Row> = emptyList()): Today {
    val due = dueToday(s, now).filter { it.status == "open" }
    val late = s.overdue.filter { it.status == "open" }
    val todo = due.sortedBy { it.at ?: 0L }
    val plain = { r: Row -> PlainRow(r.key, r.at, status = r.status) }
    val timed = meetings.filter { it.startsAt != null }
    val pick = upNext(timed.map { PlainRow(it.key, it.startsAt, it.endsAt) }, todo.map(plain), now)
    val task = todo.firstOrNull { it.key == pick.task }
    val entries = todayRows(
        late.map(plain),
        timed.map {
            PlainRow(it.key, it.startsAt, it.endsAt)
        },
        todo.map(plain),
        pick,
        now,
        unassignedRowGroups(s.unassigned, allMeetings, now).filter {
            !it.first.old
        }.sumOf { it.first.keys.size }
    )
    return Today(
        task,
        todo.filter {
            it != task
        },
        pick.lead == "task" || pick.lead == "undated",
        entries,
        (late + todo + timed).associateBy { it.key }
    )
}

// web TodayList riskNotes: "At risk · due ... · N short" for each dated task the free time before its due time cannot
// cover, keyed by row key. A task whose meeting block is still ahead is planned, so it is left out.
fun riskNotes(s: Split, meetings: List<Row>, profile: String?, now: Long): Map<String, String> {
    val timed = timedMeetings(meetings, profile)
    val minute = now / MINUTE_MS * MINUTE_MS
    val blocked = timed.filter { isBlock(it) && it.endsAt!! > minute }.map { "${it.profile}:${it.id}" }.toSet()
    val dated = (s.overdue + s.today + s.later).filter { it.at != null && "${it.profile}:block:${it.id}" !in blocked }
    return atRisk(dated.map { it to it.at!! }, timed.map { it.startsAt!! to it.endsAt!! }, minute)
        .associate { (row, short) ->
            row.key to "At risk · due ${whenText(row.at!!, minute)} · ${minutesText(short)} short"
        }
}

// A weekly goal is an item with status goal whose at is a time in its week; a task links to it by its goal column.
const val GOAL = "goal"
const val MAX_GOALS = 3

fun goalsOf(items: List<Row>, now: Long, profile: String? = null): List<Row> {
    val start = weekStart(now)
    val end = dayPlus(start, DAYS_PER_WEEK.toLong())
    return items.filter {
        !it.deleted && it.status == GOAL && it.at != null && it.at!! >= start && it.at!! < end &&
            matchesProfile(profile, it)
    }.sortedBy { it.madeAt }
}

// The goal with this id when it is live and in this week or next, else null: the goals a new task can be added to.
fun goalToLink(
    items: List<Row>,
    id: String?,
    now: Long
): Row? = (goalsOf(items, now) + goalsOf(items, dayPlus(weekStart(now), DAYS_PER_WEEK.toLong()))).firstOrNull {
    it.id == id
}

fun linkedTo(items: List<Row>, goal: Row) = items.filter {
    !it.deleted && it.profile == goal.profile && it.goal == goal.id && (it.status == "open" || it.status == "done")
}

class Progress(val done: Int, val total: Int)
fun goalProgress(items: List<Row>, goal: Row) = linkedTo(items, goal).let { t ->
    Progress(
        t.count {
            it.status == "done"
        },
        t.size
    )
}

// web goals.ts goalNext: the goal's open task due soonest, undated ones last.
data class GoalTally(val done: Int, val total: Int, val risk: Boolean)

// One line for the week's goals on Overview (web goals.ts goalsLine).
fun goalsLine(goals: List<GoalTally>): String {
    val done = goals.count { it.total > 0 && it.done == it.total }
    return listOfNotNull("At risk".takeIf { goals.any { it.risk } }, "$done of ${goals.size} done").joinToString(" · ")
}

fun goalNext(items: List<Row>, goal: Row): String? = linkedTo(items, goal).filter {
    it.status == "open"
}.minByOrNull { it.at ?: Long.MAX_VALUE }?.let { shownTitle(it) }

// A goal is at risk when its open tasks' estimates, summed, exceed the free work minutes left this week.
fun goalAtRisk(items: List<Row>, goal: Row, freeMin: Long) = linkedTo(items, goal).filter {
    it.status == "open"
}.sumOf { taskMinutes(shownTitle(it)) } > freeMin

// A goal's tasks, open ones first then done, and its done/total count.
fun goalTasks(items: List<Row>, goal: Row): List<Row> = linkedTo(items, goal).sortedBy { it.status != "open" }

class Week(val start: Long, val label: String, val goals: List<Row>)

const val GOAL_WEEKS = 8
private const val MIDDAY_MS = 12 * HOUR_MS

// Goals of next week, this week and the 7 before it, newest first; weeks without goals are left out.
fun goalHistory(items: List<Row>, now: Long, profile: String? = null): List<Week> {
    val monday = weekStart(now)
    val out = ArrayList<Week>()
    for (i in -1 until GOAL_WEEKS) {
        val day = dayPlus(monday, -DAYS_PER_WEEK.toLong() * i) + MIDDAY_MS
        val goals = goalsOf(items, day, profile)
        if (goals.isEmpty()) continue
        val label = when (i) {
            -1 -> "Next week"
            0 -> "This week"
            1 -> "Last week"
            else -> DateTimeFormatter.ofPattern(
                "EEE d MMM",
                Locale.ENGLISH
            ).format(Instant.ofEpochMilli(day).atZone(codexZone))
        }
        out.add(Week(weekStart(day), label, goals))
    }
    return out
}

fun titleKey(t: String?) = (t ?: "").trim().lowercase()

// Why a goal of this week cannot move to next week, if it cannot.
fun moveBlock(items: List<Row>, goal: Row, now: Long): String? {
    val mine = goalsOf(items, dayPlus(weekStart(now), DAYS_PER_WEEK.toLong()), goal.profile)
    if (mine.size >= MAX_GOALS) return "Next week is full ($MAX_GOALS goals)"
    val taken = mine.any { titleKey(it.title) == titleKey(goal.title) }
    return if (taken) "Already a goal next week with this title" else null
}

// Item, meeting, wiki and job hits of the search (web codex/data/ask/search.ts): every word of the query must appear in
// the row. route is the Codex route a wiki or job hit opens.
class Hit(
    val row: Row,
    val title: String,
    val snippet: String,
    val route: String? = null,
    val state: String? = null,
    val done: Boolean = false
)
class Hits(
    val tasks: List<Hit>,
    val meetings: List<Hit>,
    val wiki: List<Hit> = emptyList(),
    val jobs: List<Hit> = emptyList()
) { val total get() = tasks.size + meetings.size + wiki.size + jobs.size }

// A transcript search hit opens its meeting with the transcript unfolded and searched for the query.
fun saidRoute(key: String, query: String): String = "meeting:$key" + query.replace('\u0001', ' ').trim().let {
    if (it.isEmpty()) "" else "#said=$it"
}
fun saidOf(route: String): String? = route.substringAfter('#', "").takeIf {
    it.startsWith("said=")
}?.removePrefix("said=")

// A meeting whose stored transcript matches the query, as the hub's transcripts/search answers it.
class TranscriptHit(val profile: String, val id: String, val snippet: String)

// The hub's transcript hits as meeting hits, in the hub's order, for live meetings of the profile that have every
// @person (web search.ts).
fun transcriptHits(
    meetings: List<Row>,
    said: List<TranscriptHit>,
    profile: String?,
    people: List<String> = emptyList()
): List<Hit> {
    val byKey = liveRows(meetings).filter {
        matchesProfile(profile, it) && attends(it, people)
    }.associateBy { "${it.profile}:${it.id}" }
    return said.mapNotNull { h ->
        byKey["${h.profile}:${h.id}"]?.let { m ->
            Hit(
                m,
                meetingTitle(m),
                listOfNotNull(m.startsAt?.let(::dayLabel), h.snippet).joinToString(" · ")
            )
        }
    }
}

fun snippet(words: List<String>, vararg texts: String?): String {
    for (t in texts) {
        if (t.isNullOrEmpty()) continue
        val low = t.lowercase()
        val i = words.map { low.indexOf(it) }.filter { it >= 0 }.minOrNull() ?: continue
        val from = maxOf(0, i - SNIPPET)
        val to = minOf(t.length, i + SNIPPET)
        return (if (from > 0) "..." else "") + t.substring(from, to).replace(SPACES, " ").trim() +
            (if (to < t.length) "..." else "")
    }
    return ""
}

private const val SNIPPET = 48
private const val CLAIM_HITS = 30
private val SPACES = Regex("\\s+")

fun searchAll(st: CodexState, query: String, profile: String?, now: Long = System.currentTimeMillis()): Hits {
    // Filter tokens (is:, due:, @, #) narrow tasks; @ also narrows meetings and is a required word for wiki and jobs.
    val q = parseQuery(query)
    val words = q.words
    val found = taskSearchRows(st.items, profile, query, now)
    val metRows =
        searchMeetings(st.meetings.filter { !it.deleted && matchesProfile(profile, it) }, words, now, q.people)
    if (words.isEmpty() && q.people.isEmpty() && found.isEmpty() && metRows.isEmpty()) {
        return Hits(
            emptyList(),
            emptyList()
        )
    }
    val tasks = found.map {
        Hit(
            it,
            shownTitle(it),
            searchMarks(it, query).snip?.text ?: "",
            state = hitState(it, now),
            done = it.status == "done"
        )
    }
    val meetings = metRows
        .map {
            Hit(
                it,
                meetingTitle(it),
                hitSnippet(
                    meetingTitle(it),
                    words,
                    it.str("summary"),
                    it.str("decisions"),
                    it.str("notes"),
                    it.str("people")
                ),
                state = it.startsAt?.let { at -> meetingWhen(at, now) }
            )
        }
    val wikiHits = searchWiki(
        st.pages.filter {
            matchesProfile(profile, it)
        },
        st.facts.filter { matchesProfile(profile, it) },
        (words + q.people).joinToString(" ")
    )
    val ranked = searchWikiJobs(wikiHits.pages, wikiHits.claims, jobsOf(st.jobs, profile), words, q.people)
    val wiki = ranked.pages.map {
        Hit(it, pageTitle(it), hitSnippet(pageTitle(it), words, it.str("summary")), "wiki:${it.key}")
    } +
        ranked.claims.take(CLAIM_HITS).map { Hit(it, it.str("text") ?: "", "", claimRoute(it)) }
    val jobs = ranked.jobs.map {
        Hit(
            it,
            jobName(it),
            hitSnippet(jobName(it), words, it.str("prompt")),
            "job:${it.key}"
        )
    }
    return Hits(tasks, meetings, wiki, jobs)
}

const val OVERDUE = "Overdue"

// An Overview Today task row: overdue (late) and its risk note, if any.
data class TodayRowText(val late: Boolean, val risk: String?)

// web todayTaskText: an Overview Today task's title, an overdue row's due text, else its risk note or time, extra and
// origin; an overdue row has the Overdue badge.
data class TodayTaskText(val title: String, val due: String?, val meta: String?, val badge: String? = null)

fun todayTaskText(r: Row, late: Boolean, risk: String?, parts: TaskMetaParts, now: Long): TodayTaskText {
    val meta = listOfNotNull(
        r.at?.takeIf {
            hasTime(it)
        }?.let { clock(it) },
        parts.extra.ifEmpty { null },
        parts.origin.ifEmpty { null }
    ).joinToString(" · ")
    return TodayTaskText(
        shownTitle(r),
        if (late) dueText(r, now) else null,
        if (late) {
            null
        } else {
            risk ?: meta.ifEmpty {
                null
            }
        },
        OVERDUE.takeIf { late }
    )
}
