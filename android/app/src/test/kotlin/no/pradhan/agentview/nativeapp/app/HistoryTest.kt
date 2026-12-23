package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.app.hub.isGone
import no.pradhan.agentview.nativeapp.app.menu.listRoute
import no.pradhan.agentview.nativeapp.codex.CodexState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Every way to open a screen, with where Back leads.
class HistoryTest {
    private val a = Place(CHAT_ROUTE, "a")
    private val b = Place(CHAT_ROUTE, "b")
    private val c = Place(CHAT_ROUTE, "c")
    private val build = Place(CHAT_ROUTE, "build")
    private val transcript = build.copy(transcript = true)
    private val meeting = Place("meeting:m")
    private val library = Place("wiki:work:p#claim")
    private val start = History()

    private fun History.name() = with(top) {
        listOf(route.substringBefore('#'), id).filter { it.isNotEmpty() }.joinToString(" ") +
            if (transcript) " transcript" else ""
    }

    // The screens Back shows until it leaves the app.
    private fun way(from: History, passed: (Place) -> Boolean = { false }): List<String> {
        var at = from
        val out = mutableListOf<String>()
        while (at.canGoBack) {
            at = at.back(passed)
            out += at.name()
        }
        return out
    }

    private fun link(l: DeepLink, open: Place = a) = placeFor(l, open)!!

    private fun History.open(l: DeepLink, open: Place = a) = link(l, open).let { if (l.starts) start(it) else go(it) }

    @Test fun everyWayInAndItsWayBack() {
        val sessions = start.tap(Tab.Sessions)
        val chat = sessions.go(a)
        val tasks = start.tap(Tab.Tasks)
        val ways = mapOf(
            "a row in Sessions" to (chat to listOf("sessions", "assistant")),
            "a chat from the thread" to (start.go(a) to listOf("assistant")),
            "the running line or a build's card" to (chat.go(b) to listOf("chat a", "sessions", "assistant")),
            "a build's page after its conversation" to
                (sessions.go(build).go(transcript).closeTo(build) to listOf("sessions", "assistant")),
            "a build opened on its conversation, then closed" to
                (start.go(transcript).closeTo(build) to listOf("assistant")),
            "an agent in a chat" to (chat.go(Place(AGENT_ROUTE, "x")) to listOf("chat a", "sessions", "assistant")),
            "a page of the menu" to (tasks.go(Place("more/usage")) to listOf("tasks", "assistant")),
            "a tool" to (start.go(Place("more/tools")).go(Place("more/mcp")) to listOf("more/tools", "assistant")),
            "a meeting in Meetings" to (start.tap(Tab.Meetings).go(meeting) to listOf("meetings", "assistant")),
            "a meeting in the thread" to (start.go(meeting) to listOf("assistant")),
            "a task's meeting" to (tasks.go(meeting) to listOf("tasks", "assistant")),
            "a claim in a chat" to
                (chat.open(DeepLink(codexRoute = library.route)) to listOf("chat a", "sessions", "assistant")),
            "a memory in a chat" to
                (chat.open(DeepLink(codexRoute = "wiki:memory#f")) to listOf("chat a", "sessions", "assistant")),
            "a sketch in a chat" to (chat.open(sketchLink("a.html")) to listOf("chat a", "sessions", "assistant")),
            "a chat's meeting, then a chat" to
                (chat.go(meeting).go(b) to listOf("meeting:m", "chat a", "sessions", "assistant")),
            "the settings a fault names" to
                (tasks.open(DeepLink(page = "settings", slug = "models")) to listOf("tasks", "assistant")),
            "a new chat from a chat" to
                (chat.open(DeepLink(chat = "b"), b) to listOf("chat a", "sessions", "assistant")),
            "Add task" to (tasks.open(DeepLink(action = Shortcut.ADD_TASK)) to listOf("tasks", "assistant")),
            "Share to a chat" to (tasks.open(DeepLink(view = "agents")) to listOf("tasks", "assistant"))
        )
        for ((name, w) in ways) assertEquals(name, w.second, way(w.first))
    }

    @Test fun aNotificationReturnsToTheScreenThatWasOpen() {
        val open = start.tap(Tab.Meetings).go(meeting).open(DeepLink(chat = "b"), b)
        assertEquals(listOf("meeting:m", "meetings", "assistant"), way(open))
    }

    @Test fun theAppItStartedGoesToThePageThatHoldsIt() {
        assertEquals(listOf("sessions", "assistant"), way(start.open(DeepLink(chat = "a", starts = true))))
        assertEquals(listOf("meetings", "assistant"), way(start.start(meeting)))
        assertEquals(listOf("assistant"), way(start.open(DeepLink(view = "sessions", starts = true))))
        val newChat = start.open(DeepLink(action = Shortcut.NEW_CHAT, starts = true)).open(DeepLink(chat = "a"))
        assertEquals(listOf("sessions", "assistant"), way(newChat))
    }

    @Test fun aTabReturnsToTheTabBeforeEachOnce() {
        val tabs = start.tap(Tab.Tasks).tap(Tab.Meetings).tap(Tab.Sessions).tap(Tab.Tasks)
        assertEquals(listOf("sessions", "meetings", "assistant"), way(tabs))
        assertEquals(listOf("tasks", "assistant"), way(start.tap(Tab.Tasks).tap(Tab.Codex)))
        assertFalse(start.canGoBack)
    }

    @Test fun theShownTabGoesToItsTopAndAddsNothing() {
        val meetings = start.tap(Tab.Meetings)
        val top = meetings.go(meeting).tap(Tab.Meetings)
        assertEquals(way(meetings), way(top))
        assertEquals("meetings", top.name())
        assertTrue(top.top.key != meetings.top.key)
        // From a page of the menu a tab is a step like any other.
        assertEquals(listOf("more/usage", "assistant"), way(start.go(Place("more/usage")).tap(Tab.Codex)))
    }

    @Test fun stepsAsideReturnToWhereTheyBegan() {
        val chat = start.tap(Tab.Sessions).go(a)
        assertEquals(listOf("chat a", "sessions", "assistant"), way(chat.aside(b).aside(c)))
        assertEquals(chat, chat.aside(b).aside(c).aside(a))
    }

    @Test fun upFromABuildIsAStep() {
        val up = start.tap(Tab.Sessions).go(a).go(build).go(a)
        assertEquals(listOf("chat build", "sessions", "assistant"), way(up))
    }

    @Test fun aBuildsTranscriptGoesToTheTasksOnlyFromThere() {
        assertEquals(listOf("chat build", "chat a", "assistant"), way(start.go(a).go(build).go(transcript)))
        assertEquals(listOf("chat a", "assistant"), way(start.go(a).go(transcript)))
    }

    @Test fun noScreenTwiceInARowAndNoLoop() {
        val chat = start.go(a)
        assertEquals(chat, chat.go(a))
        assertEquals(listOf("chat a", "assistant"), way(chat.go(b).go(a).go(b)))
        assertEquals(listOf("assistant"), way(start.go(library).go(Place("wiki:work:p"))))
    }

    @Test fun whatIsGoneIsPassedOver() {
        val open = start.tap(Tab.Sessions).go(a).go(meeting).go(b)
        assertEquals(listOf("chat a", "sessions", "assistant"), way(open) { it == meeting })
        assertEquals(listOf("meeting:m", "sessions", "assistant"), way(open) { it == a })
        assertTrue(isGone("meeting:m#notes", CodexState(loaded = true)))
        assertFalse(isGone("meeting:m", CodexState(loaded = false)))
        assertFalse(isGone("person:Ada", CodexState(loaded = true)))
    }

    @Test fun theWayIsKeptWhenAndroidStopsTheApp() {
        val open = start.tap(Tab.Meetings).tap(Tab.Meetings).go(meeting).go(build).go(transcript).aside(b)
        assertEquals(open, historyOf(open.encode()))
        assertEquals(start, historyOf(null))
        assertEquals(start, historyOf("not a history"))
    }

    @Test fun theMarkedTabIsWhereYouAre() {
        assertEquals(Tab.Meetings, start.tap(Tab.Meetings).go(meeting).tab)
        assertEquals(Tab.Sessions, start.go(a).go(Place(AGENT_ROUTE, "x")).tab)
        assertEquals(null, start.go(Place(listRoute("wiki"))).go(library).tab)
    }
}
