package no.pradhan.agentview.nativeapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.rememberInMemory
import no.pradhan.agentview.nativeapp.app.hub.review
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.autopilot.AutopilotPage
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.JobPageView
import no.pradhan.agentview.nativeapp.codex.jobs.JobsListPage
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPage
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingsListPage
import no.pradhan.agentview.nativeapp.codex.meetings.PersonPage
import no.pradhan.agentview.nativeapp.codex.meetings.SeriesPage
import no.pradhan.agentview.nativeapp.codex.meetings.SeriesValuePage
import no.pradhan.agentview.nativeapp.codex.meetings.newNotes
import no.pradhan.agentview.nativeapp.codex.overview.saidOf
import no.pradhan.agentview.nativeapp.codex.overview.saidRoute
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.wiki.MEMORY
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewListPage
import no.pradhan.agentview.nativeapp.codex.wiki.WikiIndexPage
import no.pradhan.agentview.nativeapp.codex.wiki.WikiPageView
import no.pradhan.agentview.nativeapp.codex.wiki.memoryPage
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.av

// The pages the Codex tab shows beyond Overview, Tasks and Board: Meetings, Wiki and Jobs with the pages under them.
// Meetings, Wiki and Jobs are tab roots, passed as the page value. A pushed route is "meeting:<key>" (ending in #notes
// to focus My notes, or #said=<query> to open the transcript searched for it), "person:<name>", "wiki:<key>" (ending in
// #<claim id> to open a claim), "job:<key>", "jobnew:<key>" (a job just added, its Edit sheet open), "series:<key>",
// "series-value", "review" or "autopilot".
val EXTRA_ROOTS = setOf("meetings", "jobs", "wiki")
const val ROUTE_SEP = '\u0001'

fun routesOf(text: String): List<String> = if (text.isEmpty()) emptyList() else text.split(ROUTE_SEP)
fun pushRoute(text: String, route: String) = if (text.isEmpty()) route else text + ROUTE_SEP + route
fun popRoute(text: String) = text.substringBeforeLast(ROUTE_SEP, "")

private fun keyOf(route: String) = route.substringAfter(':')

fun routeTitle(route: String, st: CodexState): String = when {
    route == "meetings" -> "Meetings"
    route.startsWith("meeting:") -> "Meeting"
    route.startsWith("person:") -> "Person"
    route.startsWith("series:") -> "Series"
    route == "series-value" -> "Series value"
    route == "review" -> "Review claims"
    route == "autopilot" -> "Reply for me in Slack"
    route == "wiki" || route.startsWith("wiki:") -> "Library"
    route == "jobs" -> "Routines"
    route == "search" -> "Search"
    else -> jobTitle(route, st)
}

// A job page has one heading: the job's name is the header title.
private fun jobTitle(route: String, st: CodexState) =
    st.jobs.firstOrNull { it.key == keyOf(route) && !it.deleted }?.let(::jobName) ?: "Job"

// The wiki page a claim sits on, as a route ending in #<claim id>; a claim with no page opens Memory.
fun claimRoute(f: Row): String = (
    f.str("page_id")?.ifEmpty {
        null
    }?.let { "wiki:${f.profile}:$it" } ?: "wiki:$MEMORY"
    ) + "#${f.id}"

@Composable
fun ExtraContent(
    route: String,
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    ops: CodexOps,
    chips: Set<String>,
    decisions: Boolean,
    onChip: (String) -> Unit,
    push: (String) -> Unit,
    pop: () -> Unit,
    onReplies: () -> Unit,
    onTask: (Row) -> Unit,
) {
    val key = keyOf(route)
    val wikiRoute = route.substringBefore('#')
    val anchor = route.substringAfter('#', "").ifEmpty { null }
    val openMeeting = { m: Row -> push("meeting:${m.key}") }
    val scope = rememberCoroutineScope()
    val openChat: (String) -> Unit = { id ->
        scope.launch {
            if (hub.openSaved(id)) hub.link.value = DeepLink(view = "agents")
        }
    }
    when {
        route == "meetings" -> MeetingsListPage(hub, st, profile, now, chips, decisions, onChip, {
            push("meeting:${it.key}#notes")
        }, openMeeting, { m, q -> push(saidRoute(m.key, q)) })
        route.startsWith("meeting:") -> {
            val m = st.meetings.firstOrNull { it.key == keyOf(wikiRoute) && !it.deleted }
            if (m == null) {
                EmptyState("This meeting is gone", icon = "calendar", small = false, hue = av.cMeeting, action = {
                    Button("Back", pop, size = ButtonSize.Sm)
                })
            } else {
                MeetingPage(
                    hub, st, m, now, actions, ops, openMeeting, {
                        push("person:$it")
                    }, { push("series:$it") }, onTask,
                    if (anchor == "notes") {
                        (
                            {
                                pop()
                                push(wikiRoute)
                            }
                            )
                    } else {
                        null
                    },
                    saidOf(route)
                )
            }
        }
        route.startsWith("series:") -> SeriesPage(hub, st, key, now, actions, openMeeting)
        route == "series-value" -> SeriesValuePage(st, profile, now, openMeeting)
        route == "review" -> ReviewListPage(
            st,
            profile,
            ops.review,
            hub.readOnly,
            pop,
            { f -> push(claimRoute(f)) },
            openChat
        )
        route == "autopilot" -> AutopilotPage(hub, st, now, onReplies, onTask)
        route.startsWith(
            "person:"
        ) -> PersonPage(hub, st, key, now, actions, ops, openMeeting, { f -> push(claimRoute(f)) }, onTask) {
            push("meeting:${it.key}#notes")
        }
        route == "wiki" -> WikiIndexPage(
            st, profile, now, actions, hub.readOnly, {
                push("wiki:${it.key}")
            }, { f -> push(claimRoute(f)) }, { push("review") }, { push("wiki:$MEMORY") },
            if (hub.readOnly) null else ({ text -> hub.askCodex(text, proposalProfile(null, profile)) })
        )
        wikiRoute == "wiki:$MEMORY" -> WikiPageView(
            st,
            memoryPage(
                st.facts.filter {
                    matchesProfile(profile, it)
                }
            ),
            profile, now, actions, ops.review, { push("review") }, pop, openChat, anchor,
            if (hub.readOnly) null else ({ text -> hub.rememberInMemory(text, proposalProfile(null, profile)) })
        )
        route.startsWith("wiki:") -> {
            val p = st.pages.firstOrNull { it.key == keyOf(wikiRoute) && !it.deleted }
            if (p == null) {
                EmptyState("This page is gone", icon = "book", small = false, hue = av.cKnowledge, action = {
                    Button("Back", pop, size = ButtonSize.Sm)
                })
            } else {
                WikiPageView(
                    st, p, profile, now, actions, ops.review, { push("review") }, pop, openChat, anchor,
                    onAsk = if (hub.readOnly) {
                        null
                    } else {
                        (
                            { text ->
                                hub.askCodex(
                                    text,
                                    p.profile
                                )
                            }
                            )
                    },
                    readOnly = hub.readOnly, onTask = onTask, onMeeting = openMeeting
                )
            }
        }
        route == "jobs" -> JobsListPage(hub, st, profile, now, actions, {
            push("autopilot")
        }, { push("jobnew:${it.key}") }) { push("job:${it.key}") }
        else -> {
            val j = st.jobs.firstOrNull { it.key == key && !it.deleted }
            if (j == null) {
                EmptyState("This job is gone", icon = "history", small = false, hue = av.cJob, action = {
                    Button("Back", pop, size = ButtonSize.Sm)
                })
            } else {
                JobPageView(hub, st, j, now, actions, route.startsWith("jobnew:"), onTask)
            }
        }
    }
}

@Composable
fun ExtraMenu(
    route: String,
    hub: Hub,
    profile: String?,
    now: Long,
    decisions: Boolean,
    onDecisions: () -> Unit,
    push: (String) -> Unit,
    close: () -> Unit
) {
    if (route != "meetings") return
    MenuItem("Decisions", "check", {
        close()
        onDecisions()
    }, checked = decisions)
    MenuItem("Series value", "graph", {
        close()
        push("series-value")
    })
    MenuItem("Take notes", "edit", {
        close()
        val row = newNotes(if (profile == PERSONAL) PERSONAL else WORK, now)
        if (hub.codex.add(row)) push("meeting:${row.key}")
    })
}
