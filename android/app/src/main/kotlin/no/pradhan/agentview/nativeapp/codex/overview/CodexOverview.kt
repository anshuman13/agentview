package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.isFinished
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.jobsOf
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.search.attends
import no.pradhan.agentview.nativeapp.codex.search.hitSnippet
import no.pradhan.agentview.nativeapp.codex.search.hitState
import no.pradhan.agentview.nativeapp.codex.search.overdue
import no.pradhan.agentview.nativeapp.codex.search.parseQuery
import no.pradhan.agentview.nativeapp.codex.search.searchMarks
import no.pradhan.agentview.nativeapp.codex.search.searchMeetings
import no.pradhan.agentview.nativeapp.codex.search.searchWikiJobs
import no.pradhan.agentview.nativeapp.codex.search.taskSearchRows
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.dueToday
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.ranked
import no.pradhan.agentview.nativeapp.codex.wiki.searchWiki

// The pieces of the Mordin Overview.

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
@Serializable class SyncPaused(val scan: String = "", val until: Long = 0, val reason: String = "")

// Something that waits for an account: since when, or when it is due.
@Serializable
data class FullWait(val what: String = "", val since: Long? = null, val due: Long? = null)

// Every Claude account is at its limit until then, with what waits in the order it will run (shared/hub/types.ts).
@Serializable
data class FullAccounts(val until: Long = 0, val accounts: Int = 0, val waits: List<FullWait> = emptyList())

// A scan that failed at least as recently as it succeeded, or has stalled since its
// last success.
val SyncScan.bad get() = !missing && ((error != null && (failed ?: 0) >= (ok ?: 0)) || ((stalled ?: 0) > (ok ?: 0)))

fun failedCalendars(scans: List<SyncScan>) = scans.filter { it.scan.startsWith("calendar:") && it.bad }

// The Claude account whose claude.ai connectors hold the calendar.
fun calendarAccount(scan: SyncScan) = if (scan.scan == "calendar:personal") "main" else "alt"

fun actionsOf(items: List<Row>, m: Row) = items.filter {
    !it.deleted && it.meetingId == m.id && it.profile == m.profile
}

fun doneCount(done: Int, open: Int) = if (done > 0) "$done of ${done + open} done" else null

// web todayDone: the "N of M done" badge Overview Today and the Tasks Today header share; undated tasks do not count.
fun todayDone(s: Split, now: Long) = doneCount(
    s.doneToday.count {
        it.status == "done"
    },
    (dueToday(s, now) + s.overdue).filter { it.status == "open" && it.at != null }.distinctBy { it.key }.size
)

// A weekly goal is an item with status goal; the planning board replaced the goal pages, the rows stay and search
// leaves them out of tasks.
const val GOAL = "goal"

// Item, meeting, wiki and job hits of the search: every word of the query must appear in
// the row. route is the route a wiki or job hit opens.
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

fun saidRoute(key: String, query: String): String = "meeting:$key" + query.replace('\u0001', ' ').trim().let {
    if (it.isEmpty()) "" else "#said=$it"
}
fun saidOf(route: String): String? = route.substringAfter('#', "").takeIf {
    it.startsWith("said=")
}?.removePrefix("said=")

// A meeting whose stored transcript matches the query, as the hub's transcripts/search answers it.
class TranscriptHit(val profile: String, val id: String, val snippet: String)

// The hub's transcript hits as meeting hits, in the hub's order, for live meetings of the profile that have every
// @person.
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
            done = isFinished(it)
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
