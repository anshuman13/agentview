package no.pradhan.agentview.nativeapp.codex.search

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.board.PROJECT
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.isFinished
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.GOAL
import no.pradhan.agentview.nativeapp.codex.overview.Hit
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.rowProfile
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.wiki.sourcesOf
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.queryWords

// Plain words, #tags, @people and the is:/due: filters; an unknown is:/due:
// value stays a word.
class Query(
    val words: List<String>,
    val tags: List<String>,
    val people: List<String>,
    val isOf: List<String>,
    val due: List<String>
) {
    val empty get() = words.isEmpty() && tags.isEmpty() && people.isEmpty() && isOf.isEmpty() && due.isEmpty()
    val onlyFinished get() = "done" in isOf
}

private val IS = mapOf(
    "open" to listOf("open", "suggested"),
    "done" to listOf("done", "dismissed"),
    "note" to listOf("note"),
    "review" to listOf("suggested"),
    "unassigned" to listOf("unassigned")
)
private val DUE = listOf("today", "overdue", "week")

fun parseQuery(query: String): Query {
    val words = mutableListOf<String>()
    val tags = mutableListOf<String>()
    val people = mutableListOf<String>()
    val isOf = mutableListOf<String>()
    val due = mutableListOf<String>()
    for (w in queryWords(query)) when {
        w.startsWith("#") -> if (w.length > 1) tags += w.drop(1)
        w.startsWith("@") -> if (w.length > 1) people += w.drop(1)
        w.startsWith("is:") && w.removePrefix("is:") in IS -> isOf += w.removePrefix("is:")
        w.startsWith("due:") && w.removePrefix("due:") in DUE -> due += w.removePrefix("due:")
        else -> words += w
    }
    return Query(words, tags, people, isOf, due)
}

// Indexes of every occurrence of each plain word, #tag and @person word,
// case-insensitive, sorted.
fun matchHits(text: String?, query: String): List<Int> {
    val q = parseQuery(query)
    val t = (text ?: "").lowercase()
    val hits = sortedSetOf<Int>()
    for (w in q.words + q.tags + q.people) {
        var i = t.indexOf(w)
        while (i >= 0) {
            hits.addAll(i until i + w.length)
            i = t.indexOf(w, i + 1)
        }
    }
    return hits.toList()
}

fun searchPlain(query: String) = parseQuery(query).words.joinToString(" ")

// A meeting, wiki page or job hit's snippet only when its title has none of
// the plain words.
fun hitSnippet(title: String, words: List<String>, vararg texts: String?): String =
    if (matchHits(title, words.joinToString(" ")).isNotEmpty()) "" else snippet(words, *texts)

class Snip(val text: String, val hits: List<Int>)
class Marks(val title: List<Int>, val snip: Snip?)

// The plain words marked in the title the row shows; when it has none, the
// marked snippet of notes, people, source or #tags. #tag, @person and is:/due: tokens are never marked.
fun searchMarks(row: Row, query: String, title: String = shownTitle(row)): Marks {
    val words = parseQuery(query).words
    val plain = words.joinToString(" ")
    val hits = matchHits(title, plain)
    val text = if (hits.isNotEmpty() || words.isEmpty()) {
        ""
    } else {
        snippet(
            words,
            row.text,
            row.people,
            row.source,
            tagList(row.tags?.lowercase()).joinToString(" ") { "#" + it.removePrefix("#") }
        )
    }
    return Marks(hits, if (text.isEmpty()) null else Snip(text, matchHits(text, plain)))
}

fun checkLabel(row: Row, done: Boolean, picking: Boolean, selected: Boolean): String {
    val t = shownTitle(row)
    return if (picking) {
        (if (selected) "Deselect $t" else "Select $t")
    } else if (row.status == "dismissed") "Restore $t" else if (done) "Mark not done" else "Mark $t done"
}

fun searchSnip(row: Row, query: String): String = searchMarks(row, query).snip?.text ?: ""

private fun dueBefore(due: String, now: Long): Long =
    java.time.Instant.ofEpochMilli(now).atZone(codexZone).toLocalDate()
        .plusDays(
            when (due) { "week" -> DAYS_PER_WEEK.toLong()
                "today" -> 1L
                else -> 0L }
        ).atStartOfDay(codexZone).toInstant().toEpochMilli()

// The rule of the Tasks Overdue section, open and due before the start of
// today.
fun overdue(
    r: Row,
    now: Long
): Boolean = r.status == "open" && r.at.let { it != null && it < dueBefore("overdue", now) }

private fun passes(q: Query, r: Row, now: Long): Boolean {
    if (!q.isOf.all { r.status in IS.getValue(it) }) return false
    if (q.due.isEmpty()) return true
    val at = r.at ?: return false
    return r.status == "open" && q.due.all { if (it == "overdue") overdue(r, now) else at < dueBefore(it, now) }
}

// The filters, then every word in title, notes, people, source or tags (a
// #word in tags only, an @word in people); open and suggested first, then unassigned, then notes, then done; every word
// in the title (text when untitled) before some before none; open and unassigned rows by due time (undated last), notes
// and done rows newest first.
// Search rank groups and tiers past the plain ones: done tasks, and undated meetings.
private const val DONE_GROUP = 3
private const val UNDATED_TIER = 3

private fun changed(r: Row) = if (isClosed(r)) r.statusTime else r.updatedAt

fun searchTasks(rows: List<Row>, query: String, now: Long = System.currentTimeMillis()): List<Row> {
    val q = parseQuery(query)
    if (q.empty) return emptyList()
    val plain = q.words
    data class Hit(val row: Row, val group: Int, val tier: Int)
    val hits = rows.mapNotNull { r ->
        if (!passes(q, r, now)) return@mapNotNull null
        val tags = tagList(r.tags?.lowercase()).map { it.removePrefix("#") }
        if (!q.tags.all { w -> tags.any { it.contains(w) } }) return@mapNotNull null
        val people = (r.people ?: "").lowercase()
        if (!q.people.all { people.contains(it) }) return@mapNotNull null
        val hay = listOf(
            r.title,
            r.text,
            r.people,
            r.source,
            tags.joinToString(" ")
        ).joinToString(" ") { (it ?: "").lowercase() }
        if (!plain.all { hay.contains(it) }) return@mapNotNull null
        val title = shownTitle(r).lowercase()
        val inTitle = plain.count { title.contains(it) }
        val group = when (r.status) { "unassigned" -> 1
            "note" -> 2
            "done", "dismissed" -> DONE_GROUP
            else -> 0 }
        // Finished tasks are listed by when they were finished, wherever the words are.
        Hit(r, group, if (q.onlyFinished || inTitle == plain.size) 0 else if (inTitle > 0) 1 else 2)
    }
    return hits.sortedWith(
        compareBy<Hit>({ it.group }, { it.tier }).then { a, b ->
            if (a.group <= 1) {
                val x = a.row.at
                val y = b.row.at
                if (x == null) (if (y == null) 0 else 1) else if (y == null) -1 else x.compareTo(y)
            } else {
                changed(b.row).compareTo(changed(a.row))
            }
        }
    ).map { it.row }
}

// The rows Tasks search and Search rank: every live task and note of the shown profile (web isTask), not only those on
// screen.
private fun isTask(r: Row) =
    !r.deleted && (isFinished(r) || r.status !in listOf("dismissed", "point", "raised", GOAL, PROJECT))

fun taskSearchRows(
    items: List<Row>,
    profile: String?,
    query: String,
    now: Long = System.currentTimeMillis()
): List<Row> =
    searchTasks(items.filter { isTask(it) && matchesProfile(profile, it) }, query, now)

// The hits as Tasks lists them: finished tasks under the month they were finished in, all others without a heading.
fun hitGroups(hits: List<Row>, query: String, now: Long): List<Pair<String?, List<Row>>> = when {
    hits.isEmpty() -> emptyList()
    parseQuery(query).onlyFinished -> hits.groupBy { dayIn(it.statusTime, now, "MMMM") }.toList()
    else -> listOf(null to hits)
}

// What a search hit is, in the task row's words.
fun hitState(
    row: Row,
    now: Long,
    due: (Long) -> String = { whenText(it, now) },
    day: (Long) -> String = { dayIn(it, now) }
): String? = when (row.status) {
    "done", "dismissed" -> "Done ${day(row.statusTime)}"
    "note" -> "Note"
    "suggested" -> "To review"
    "unassigned" -> "Unassigned"
    else -> row.at?.let { if (overdue(row, now)) "Overdue" else "Due ${due(it)}" }
}

// Every word in the title, people, notes, summary or decisions, and
// every @person in the people. Every word in the title first, then some, then the rest; within a tier today by start,
// upcoming soonest, past newest, then undated. attends: every @person is in the meeting's
// people.
fun attends(
    row: Row,
    people: List<String>
): Boolean = people.all { row.str("people").orEmpty().lowercase().contains(it.lowercase()) }

fun searchMeetings(rows: List<Row>, words: List<String>, now: Long, people: List<String> = emptyList()): List<Row> {
    val ws = words.map { it.lowercase() }.filter { it.isNotEmpty() }
    val ps = people.map { it.lowercase() }.filter { it.isNotEmpty() }
    if (ws.isEmpty() && ps.isEmpty()) return emptyList()
    val start = dayStart(now)
    val end = dayEnd(now)
    class Scored(val row: Row, val tier: Int, val whenOf: Int, val at: Long)
    val scored = rows.mapNotNull { row ->
        if (!attends(row, ps)) return@mapNotNull null
        val hay = listOf(
            row.title,
            row.str("people"),
            row.str("notes"),
            row.str("summary"),
            row.str("decisions")
        ).joinToString(" ") { it.orEmpty().lowercase() }
        if (!ws.all { hay.contains(it) }) return@mapNotNull null
        val title = row.title.orEmpty().lowercase()
        val inTitle = ws.count { title.contains(it) }
        val at = row.startsAt
        Scored(
            row,
            if (inTitle == ws.size) 0 else if (inTitle > 0) 1 else 2,
            if (at == null) UNDATED_TIER else if (at < start) 2 else if (at < end) 0 else 1,
            at ?: 0
        )
    }
    return scored.sortedWith(
        compareBy<Scored>({ it.tier }, { it.whenOf }, { if (it.whenOf == 2) -it.at else it.at })
    ).map { it.row }
}

// Every word in the title or body of the rows the caller may show;
// every word in the title first, then some, then none; newest first within a tier. Page title over summary, claim text
// over source labels, job name over prompt.
class WikiJobHits(val pages: List<Row>, val claims: List<Row>, val jobs: List<Row>)

private fun rankRows(
    rows: List<Row>,
    words: List<String>,
    title: (Row) -> String?,
    body: (Row) -> String,
    at: (Row) -> Long
): List<Row> {
    if (words.isEmpty()) return emptyList()
    class Scored(val row: Row, val tier: Int, val at: Long)
    return rows.mapNotNull { r ->
        val t = title(r).orEmpty().lowercase()
        val hay = "$t ${body(r).lowercase()}"
        if (!words.all { hay.contains(it) }) return@mapNotNull null
        val inTitle = words.count { t.contains(it) }
        Scored(r, if (inTitle == words.size) 0 else if (inTitle > 0) 1 else 2, at(r))
    }.sortedWith(compareBy<Scored>({ it.tier }, { -it.at })).map { it.row }
}

fun searchWikiJobs(
    pages: List<Row>,
    claims: List<Row>,
    jobs: List<Row>,
    words: List<String>,
    people: List<String> = emptyList()
): WikiJobHits {
    val ws = (words + people).map { it.lowercase() }.filter { it.isNotEmpty() }
    return WikiJobHits(
        rankRows(pages, ws, { it.title }, { it.str("summary").orEmpty() }, { it.updatedAt }),
        rankRows(
            claims,
            ws,
            { it.str("text") },
            { sourcesOf(it).joinToString(" ") { s -> s.label } },
            { it.at ?: it.updatedAt }
        ),
        rankRows(jobs, ws, { it.str("name") }, { it.str("prompt").orEmpty() }, { it.updatedAt }),
    )
}

fun hitParts(
    h: Hit,
    all: Boolean
): List<String> = listOfNotNull(
    rowProfile(h.row.profile).takeIf { all },
    h.state,
    h.snippet
).filter { it.isNotEmpty() }

// The Search page chips.
val SEARCH_SCOPES = listOf(
    "all" to "All",
    "tasks" to "Tasks",
    "meetings" to "Meetings",
    "transcripts" to "Transcripts",
    "wiki" to "Library",
    "jobs" to "Routines"
)
const val SCOPE_PAGE = 50

// The filter chips under the Tasks search field and on the Search start, in
// order.
val TASK_CHIPS = listOf(
    "is:open" to "Open",
    "due:today" to "Due today",
    "due:week" to "This week",
    "due:overdue" to "Overdue",
    "is:review" to "Review",
    "is:unassigned" to "Unassigned",
    "is:note" to "Notes",
    "is:done" to "Finished"
)

private fun chipWords(query: String) = query.split(Regex("\\s+")).filter { it.isNotEmpty() }
private fun chipKey(token: String) = token.substring(0, token.indexOf(':') + 1)

// web hasToken: a chip is on when its token is a word of the query, in any case.
fun hasToken(query: String, token: String) = chipWords(query).any { it.lowercase() == token }

// web toggleToken: removes the token when it is on, else adds it last and drops the other chip tokens with its key.
fun toggleToken(query: String, token: String): String {
    val ws = chipWords(query)
    if (hasToken(query, token)) return ws.filter { it.lowercase() != token }.joinToString(" ")
    val rivals = TASK_CHIPS.map { it.first }.filter { chipKey(it) == chipKey(token) }
    return (ws.filter { it.lowercase() !in rivals } + token).joinToString(" ")
}
private const val GROUP_CAP = 5

class ScopeGroup(val key: String, val label: String, val hits: List<Hit>)

fun scopeChips(groups: List<ScopeGroup>): List<Triple<String, String, Int>> = SEARCH_SCOPES.mapNotNull { (k, label) ->
    val n = if (k == "all") groups.sumOf { it.hits.size } else groups.find { it.key == k }?.hits?.size ?: 0
    Triple(k, label, n).takeIf { k == "all" || n > 0 }
}

// web shownScope: the picked scope while the query has hits in it, else All.
fun shownScope(groups: List<ScopeGroup>, scope: String) =
    if (groups.any { it.key == scope && it.hits.isNotEmpty() }) scope else "all"

// The task filters change what All and Tasks show, not the other kinds.
fun showsTasks(scope: String) = scope == "all" || scope == "tasks"

fun scopeHits(groups: List<ScopeGroup>, scope: String, shown: Int = SCOPE_PAGE): List<Pair<ScopeGroup, List<Hit>>> =
    groups.filter {
        it.hits.isNotEmpty() && (scope == "all" || it.key == scope)
    }.map { it to it.hits.take(if (scope == "all") GROUP_CAP else shown) }

// The Search page start state, the last 5 queries and the last 5 opened hits, newest
// first, per device.
const val RECENT_CAP = 5
const val SEARCH_RECENT_KEY = "search:recent"
data class SearchRecent(val queries: List<String> = emptyList(), val opened: List<String> = emptyList())

private fun remember(list: List<String>, v: String): List<String> {
    val s = v.trim()
    return if (s.isEmpty()) list else (listOf(s) + list.filter { it != s }).take(RECENT_CAP)
}

fun rememberQuery(list: List<String>, q: String) = remember(list, q)

fun rememberOpen(list: List<String>, key: String) = remember(list, key)

// web rememberFound: a task opened from the Tasks search counts as a Search page open; key is "<profile>:<id>".
// A blank Tasks / field lists the last stored queries under the chips.
private const val RECENT_QUERIES = 5

fun blankQueries(
    queries: List<String>,
    query: String,
    picking: Boolean
) = if (picking || query.isNotBlank()) emptyList() else queries.take(RECENT_QUERIES)

fun clearQueries(r: SearchRecent) = r.copy(queries = emptyList())

fun foundTask(r: SearchRecent, query: String, key: String) = SearchRecent(
    rememberQuery(r.queries, query),
    rememberOpen(r.opened, "task:$key")
)

fun parseRecent(json: String?): SearchRecent = runCatching {
    val o = protocolJson.parseToJsonElement(json ?: "{}") as? JsonObject ?: return SearchRecent()
    fun strings(
        k: String
    ) = (o[k] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }.take(
        RECENT_CAP
    )
    SearchRecent(strings("queries"), strings("opened"))
}.getOrDefault(SearchRecent())

fun encodeRecent(r: SearchRecent): String =
    JsonObject(
        mapOf(
            "queries" to JsonArray(r.queries.map(::JsonPrimitive)),
            "opened" to JsonArray(r.opened.map(::JsonPrimitive))
        )
    ).toString()

// A remembered hit key is kind:profile:id.
private const val KEY_PARTS = 3

// The remembered keys read back live from the store; a gone row is dropped.
fun openedHits(
    keys: List<String>,
    st: CodexState,
    profile: String?,
    now: Long = System.currentTimeMillis()
): List<Pair<String, Hit>> = keys.mapNotNull { k ->
    val parts = k.split(":", limit = KEY_PARTS)
    if (parts.size < KEY_PARTS || (profile != null && profile != parts[1])) return@mapNotNull null
    val key = "${parts[1]}:${parts[2]}"
    fun find(rows: List<Row>) = rows.find { it.key == key }
    val kind = parts[0]
    when (kind) {
        "task" -> find(
            st.items.filter(::isTask)
        )?.let { Hit(it, shownTitle(it), "", state = hitState(it, now), done = isFinished(it)) }
        "meeting" -> find(
            st.meetings.filter { !it.deleted }
        )?.let { m ->
            Hit(
                m,
                meetingTitle(m),
                listOfNotNull("Meeting", m.startsAt?.let(::dayLabel)).joinToString(" · ")
            )
        }
        "wiki" -> find(liveRows(st.pages))?.let { Hit(it, pageTitle(it), "Library", "wiki:${it.key}") }
        "job" -> find(st.jobs.filter { !it.deleted })?.let { Hit(it, jobName(it), "Job", "job:${it.key}") }
        else -> null
    }?.let { kind to it }
}
