package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.item
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.meeting
import no.pradhan.agentview.nativeapp.codex.toJson
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

class BriefTest {
    private lateinit var zone: ZoneId
    private val morning = at("08:31")

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private fun line(section: String, title: String, meta: String = "", item: String = "", meeting: String = "") =
        """{"section":"$section","title":"$title","meta":"$meta","item":"$item","meeting":"$meeting"}"""

    private fun brief(text: String, rows: String?, profile: String = WORK, day: Int = 22) = Row(
        "briefs",
        "morning:$day",
        profile,
        f = mapOf(
            "kind" to "morning",
            "text" to text,
            "rows" to rows,
            "from_at" to at("00:00", day),
            "to_at" to at("08:30", day)
        ).mapValues { toJson(it.value) }
    )

    private val free = line("plan", "Free 4h", "13:00-17:00")
    private val work = brief(
        "Morning. 2 meetings and 2 tasks today, 1 needs you",
        listOf(
            line("note", "Ask Grace about the plan", "Yesterday you noted"),
            line("meetings", "Rollout review", "10:00-10:45", meeting = "review"),
            line("meetings", "Company day", "All day", meeting = "company"),
            free,
            line("tasks", "Plan the talk", item = "talk"),
            line("tasks", "Order a charger", item = "charger"),
            line("tasks", "Sort the photos", item = "photos"),
            line("waiting", "Book a room", "Barbara, 3 days", "room"),
            line("asks", "Share the numbers", "Alan, today", "numbers"),
            line("said", "Send the slides", item = "said:slides"),
            line("left", "Write the minutes", "Weekly sync, yours?", "minutes"),
            line("closed", "Share the slides with Alan", "Sent in #rollout yesterday", "shared"),
            line("maybe", "Pay the invoice", "Paid in the bank", "invoice")
        ).joinToString(",", "[", "]")
    )
    private val home = brief(
        "Morning. 1 meeting and 1 task today",
        "[${line("meetings", "Dentist", "09:00-09:30", meeting = "dentist")}]",
        PERSONAL
    )

    private val st = CodexState(
        items = listOf(
            item("talk", "Plan the talk", "at" to at("16:30"), "text" to "- [x] Topic\n- [ ] Slides\n- [ ] Demo"),
            item("charger", "Order a charger", "at" to at("09:00")),
            item("photos", "Sort the photos"),
            HomeFixture.room,
            HomeFixture.ask("numbers", "Share the numbers", "Alan Turing · DM", 2, "draft" to "Here they are"),
            item("said:slides", "Send the slides", "source" to "slack"),
            item("minutes", "Write the minutes", "status" to "suggested", "meeting_id" to "sync"),
            item("shared", "Share the slides with Alan", "status" to "done", "tags" to "auto-done"),
            item("invoice", "Pay the invoice", "tags" to "maybe-done", "text" to "Maybe done: Paid in the bank")
        ),
        meetings = listOf(
            meeting("review", "Rollout review", at("10:00"), at("10:45"), "people" to """["Ada","Grace"]"""),
            meeting("company", "Company day", at("00:00"), at("00:00", 23))
        ),
        briefs = listOf(work, home)
    )

    private fun view(briefs: List<Row>, state: CodexState = st, now: Long = morning, loading: Boolean = false) =
        briefView(briefs, BriefItems(state, now, true) { "Weekly sync" }, loading)

    @Test fun theGreetingCountsTheDayAndNamesTheFirstMeeting() {
        assertEquals(
            "Good morning. You have 2 meetings and 2 tasks today. The first is Rollout review at 10:00.",
            greeting(listOf(work))
        )
        assertEquals("2 meetings, 2 tasks", briefLine(listOf(work)))
        assertEquals(
            "Good morning. You have 3 meetings and 3 tasks today. The first is Dentist at 09:00.",
            greeting(listOf(work, home))
        )
        val one = "Good morning. You have 1 meeting and 1 task today. The meeting is Dentist at 09:00."
        assertEquals(one, greeting(listOf(home)))
        assertEquals("Good morning. You have no meetings and no tasks today.", greeting(listOf(brief("", "[]"))))
        assertNull(briefLine(listOf(brief("", "[]"))))
    }

    @Test fun onlyADayWithABriefOpensWithTheGreeting() {
        val early = newQuestion("Is it raining?", PERSONAL, at("07:00"), "early")
        val before = newQuestion("When is the training?", WORK, at("14:00", 21), "before")
        val rows = listOf(early, before)
        val slack = work.copy(id = "slack", f = work.f + ("kind" to toJson("slack")))
        val all = threadOf(rows, emptyList(), null, st.briefs + slack)
        assertEquals(listOf("before", "morning:22", "early"), all.map { it.row.id })
        assertEquals(listOf(true, true, false), all.map { it.opensDay })
        assertEquals("Today 08:30", dayLine(all[1].at, morning))
        assertEquals(listOf(work, home), all[1].briefs)
        assertEquals(listOf(home), threadOf(rows, emptyList(), PERSONAL, st.briefs).first().briefs)
        val without = threadOf(rows, emptyList(), null)
        assertEquals(listOf("before", "early"), without.map { it.row.id })
        assertEquals(emptyList<Row>(), without.flatMap { it.briefs })
    }

    @Test fun eachSectionHasItsPart() {
        val parts = (view(listOf(work)) as BriefView.Parts).parts
        fun shown(p: BriefPart) = parts.toMap().getValue(p).map { it.title to it.line }
        assertEquals(BriefPart.entries, parts.map { it.first })
        assertEquals(
            listOf(
                "Share the numbers" to "Alan · reply is drafted",
                "Send the slides" to "You said",
                "Pay the invoice" to "Maybe done · Paid in the bank"
            ),
            shown(BriefPart.Needs)
        )
        assertEquals(
            listOf(
                "Company day" to "All day",
                "Rollout review" to "2 people",
                "Plan the talk" to "1 of 3 steps done",
                "Free 4h" to "13:00-17:00"
            ),
            shown(BriefPart.Today)
        )
        assertEquals(
            listOf(null, at("10:00"), at("16:30"), null),
            parts.toMap().getValue(BriefPart.Today).map { it.at }
        )
        assertEquals(
            listOf(
                "Order a charger" to null,
                "Sort the photos" to null,
                "Book a room for the design review" to "Barbara",
                "Write the minutes" to "To confirm · Weekly sync"
            ),
            shown(BriefPart.Wait)
        )
        assertEquals(
            listOf("Share the slides with Alan" to "Sent in #rollout yesterday"),
            shown(BriefPart.Closed)
        )
        assertEquals("Yesterday you noted: Ask Grace about the plan", briefNote(listOf(work, home)))
        assertEquals("Tuesday 22 December · 08:30", briefWhen(listOf(work, home)))
    }

    @Test fun whatEndedOrWasClosedSinceIsLeftOut() {
        val talk = item("talk", "Plan the talk", "status" to "done")
        val closed = st.copy(items = st.items.filter { it.id != "talk" } + talk)
        val parts = (view(listOf(work), closed, at("11:00")) as BriefView.Parts).parts.toMap()
        assertEquals(listOf("Company day", "Free 4h"), parts.getValue(BriefPart.Today).map { it.title })
    }

    @Test fun theSheetIsEmptyLoadingOrFailed() {
        assertEquals(BriefView.Empty, view(listOf(brief("", "[$free]"))))
        assertEquals(BriefView.Failed, view(listOf(brief("", null))))
        assertEquals(BriefView.Failed, view(listOf(brief("", "not json"))))
        assertEquals(BriefView.Failed, view(emptyList()))
        assertEquals(BriefView.Loading, view(emptyList(), loading = true))
        assertEquals(BriefView.Empty, view(listOf(brief("", "[]")), loading = true))
    }
}
