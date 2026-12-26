package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.app.CARD_ROUTE
import no.pradhan.agentview.nativeapp.app.NEW_CARD
import no.pradhan.agentview.nativeapp.app.PROJECT_ROUTE
import no.pradhan.agentview.nativeapp.app.PageText
import no.pradhan.agentview.nativeapp.app.PageWriter
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.menu.LIST_PAGES
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.app.routeTitle
import no.pradhan.agentview.nativeapp.codex.board.BoardPlace
import no.pradhan.agentview.nativeapp.codex.board.column
import no.pradhan.agentview.nativeapp.codex.jobs.jobsOf
import no.pradhan.agentview.nativeapp.codex.meetings.jsonList
import no.pradhan.agentview.nativeapp.codex.meetings.peopleOf
import no.pradhan.agentview.nativeapp.codex.tasks.TASKS_ROUTE
import no.pradhan.agentview.nativeapp.codex.tasks.TaskView
import no.pradhan.agentview.nativeapp.codex.tasks.taskPage
import no.pradhan.agentview.nativeapp.codex.tasks.titleOf
import no.pradhan.agentview.nativeapp.codex.tasks.viewOf
import no.pradhan.agentview.nativeapp.codex.wiki.pageClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageProposals

// The page and the route of a place, null for a place that is not one of Mordin's.
fun codexPageOf(place: Place): Pair<CodexPage, String?>? = when {
    place.tab != null -> rootOf(place.tab!!) to null
    place.route in LIST_PAGES -> LIST_PAGES.getValue(place.route) to null
    place.route.startsWith("more/") -> null
    else -> CodexPage.Overview to place.route
}

// What a chat reads of it, with the ids its own tools find the rows by.
fun codexPageText(
    st: CodexState,
    shown: CodexShown,
    profile: String?,
    board: BoardPlace,
    now: Long
): PageText {
    val lists = CodexLists(st, profile, board, now)
    val task = shown.task?.let { k -> live(st.items, k) }
    val route = shown.route ?: (shown.page as? CodexPage.Extra)?.root
    return when {
        task != null -> pageText("Tasks", "a task") { task(task) }
        route != null -> lists.route(route.substringBefore('#'))
        shown.page == CodexPage.Board -> lists.board()
        shown.page == CodexPage.Projects -> pageText("Projects") { list("Projects", board.rows(st.items).projects) }
        else -> lists.tasks(shown.page)
    }
}

private fun live(rows: List<Row>, key: String) = rows.firstOrNull { it.key == key && !it.deleted }

private fun day(at: Long?) = at?.takeIf { it > 0 }?.let { "${dayLabel(it)} ${clock(it)}" }

private fun line(title: String, r: Row, at: Long? = null) =
    "$title (${listOfNotNull("id ${r.id}", r.profile, r.status, day(at)).joinToString(", ")})"

private fun taskLine(r: Row) = line(shownTitle(r), r, r.at)

private fun PageWriter.ids(r: Row) {
    fact("Id", r.id)
    fact("Profile", r.profile)
}

private fun PageWriter.task(r: Row) {
    fact("Open task", shownTitle(r))
    ids(r)
    fact("Status", r.status)
    fact("Due", day(r.at))
    fact("People", r.people)
    fact("Tags", r.tags)
    fact("Link", r.sourceUrl)
    fact("Text", r.text)
}

private class CodexLists(val st: CodexState, val profile: String?, val board: BoardPlace, val now: Long) {
    private fun mine(rows: List<Row>) = ofProfile(liveRows(rows))

    // Mordin's own page is a thread; what it is about are these tasks too.
    fun tasks(page: CodexPage) = pageText(if (page == CodexPage.Tasks) "Tasks" else "Mordin") {
        taskParts(viewOf(null))
    }

    private fun PageWriter.taskParts(view: TaskView) {
        val shown = taskPage(st.items, profile, view, now)
        fact("Says", shown.note)
        shown.parts.forEach { p -> list(p.label.ifEmpty { "Tasks" }, p.rows.map(::taskLine)) }
    }

    fun board(): PageText {
        val rows = board.rows(st.items)
        return pageText("Board") {
            fact("Shows the project", rows.project ?: "all")
            fact("Open column", board.tab.label)
            list("Cards", rows.columns[board.tab].orEmpty().map(::taskLine))
        }
    }

    // A route of ExtraRoutes.kt.
    fun route(route: String): PageText {
        val key = route.substringAfter(':')
        return when {
            route == NEW_CARD -> pageText("Board", "a new card") { line("It is not made yet.") }
            route.startsWith(CARD_ROUTE) -> opened("Board", "a card", st.items, key) { card(it) }
            route.startsWith(PROJECT_ROUTE) -> pageText("Projects", key) {
                fact("Open project", key)
                list("Cards", board.rows(st.items).tasksOf(key).map(::taskLine))
            }
            route.startsWith("meeting:") -> opened("Meetings", "a meeting", st.meetings, key) { meeting(it) }
            route.startsWith("wiki:") -> opened("Library", "a page", st.pages, key) { wikiPage(it) }
            route.startsWith("job:") -> opened("Routines", "a routine", st.jobs, key) { job(it) }
            route.startsWith(TASKS_ROUTE) -> viewOf(route).let { pageText(titleOf(it, now)) { taskParts(it) } }
            route.startsWith("person:") -> pageText("Meetings", key) { fact("Open person", key) }
            else -> list(route)
        }
    }

    private fun list(route: String) = pageText(routeTitle(route, st)) {
        when (route) {
            "meetings" -> {
                val ahead = mine(st.meetings).filter { (it.endsAt ?: it.startsAt ?: 0L) > now }.sortedBy { it.startsAt }
                list("Coming up", ahead.map { line(meetingTitle(it), it, it.startsAt) })
            }
            "wiki" -> list("Pages", mine(st.pages).map { line(pageTitle(it), it) })
            "jobs" -> list("Routines", jobsOf(st.jobs, profile).map { line(jobName(it), it) })
            "review" -> list("Claims to review", ofProfile(pageProposals(st.facts, null)).map(::claim))
        }
    }

    private fun ofProfile(rows: List<Row>) = rows.filter { profile == null || it.profile == profile }

    private fun claim(f: Row) = "${f.text} (id ${f.id}, ${f.profile})"

    private fun opened(page: String, what: String, rows: List<Row>, key: String, write: PageWriter.(Row) -> Unit) =
        pageText(page, what) { live(rows, key)?.let { write(it) } ?: line("It is gone.") }

    private fun PageWriter.card(r: Row) {
        val rows = board.rows(st.items)
        fact("Open card", shownTitle(r))
        ids(r)
        fact("Column", r.column?.label)
        fact("Project", rows.projectOf(r))
        fact("Subtask of", rows.parentOf(r)?.let(::taskLine))
        fact("Text", r.text)
        list("Subtasks", rows.subtasks(r).map(::taskLine))
    }

    private fun PageWriter.meeting(m: Row) {
        fact("Open meeting", meetingTitle(m))
        ids(m)
        fact("Starts", day(m.startsAt))
        fact("Ends", day(m.endsAt))
        fact("People", peopleOf(m).joinToString(", "))
        fact("Summary", m.str("summary"))
        list("Decisions", jsonList(m.str("decisions")))
        fact("Notes", m.str("notes"))
        list("Tasks", liveRows(st.items).filter { it.meetingId == m.id && it.profile == m.profile }.map(::taskLine))
    }

    private fun PageWriter.wikiPage(p: Row) {
        fact("Open page", pageTitle(p))
        ids(p)
        fact("Summary", p.str("summary"))
        val own = st.facts.filter { it.profile == p.profile }
        for (g in pageClaims(own, p.id, now)) {
            list(g.heading.ifBlank { "Claims" }, g.claims.map { claim(it.fact) })
        }
    }

    private fun PageWriter.job(j: Row) {
        fact("Open routine", jobName(j))
        ids(j)
        fact("On", if (j.long("enabled") == 1L) "yes" else "no")
        fact("Schedule", j.str("schedule"))
        fact("Next run", day(j.long("next_run_at")))
        fact("Prompt", j.str("prompt"))
    }
}
