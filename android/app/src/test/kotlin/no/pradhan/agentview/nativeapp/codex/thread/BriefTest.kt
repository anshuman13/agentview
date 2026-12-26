package no.pradhan.agentview.nativeapp.codex.thread

import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.item
import no.pradhan.agentview.nativeapp.codex.setup.SetupRow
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

    private fun line(key: String, n: Int, more: String = "") =
        """{"section":"tasks","key":"$key","n":$n,"title":"$key","why":"It is due today."$more}"""

    private fun brief(vararg lines: String, profile: String = WORK) = Row(
        "briefs",
        "morning:22",
        profile,
        f = mapOf(
            "kind" to "morning",
            "rows" to lines.joinToString(",", "[", "]"),
            "from_at" to at("00:00"),
            "to_at" to at("08:00")
        ).mapValues { toJson(it.value) }
    )

    private val slot = at("14:00") to at("15:30")
    private val plan = item("plan", "Write the rollout plan", "at" to at("09:00"))
    private val planLine = line("task:work:plan", 0, ""","slot":[${slot.first},${slot.second}]""")
    private val chats = listOf("c1" to "Online booking", "c2" to "Gift cards").map { (id, title) ->
        HomeFixture.login.copy(id, title, "/repo/bike-shop", request = null, lastActive = at("02:00"))
    }
    private val chatLine = line("chats", 1, ""","chats":["c2","c1"]""")
    private val work = brief(planLine, chatLine)
    private val rows = CardRows(chats, listOf(plan), emptyList(), listOf(work))

    private fun front(r: CardRows, around: Around = Around()) = frontOf(r, null, morning, around = around)
    private fun labels(card: Card) = buttonsOf(card, readOnly = false).map { labelsOf(card)[it] ?: it.label }
    private fun cards(r: CardRows) = cardsNow(r, null, morning, emptySet(), emptyMap())

    @Test fun aTaskOfTheBriefIsACardUntilItsTimeIsKept() {
        val card = front(rows)!!
        assertEquals("It is due today.", sentenceOf(card, morning) { null })
        val words = CardWords("Write the rollout plan", "Your task")
        assertEquals(words, cardWords(card, morning, false) { null })
        assertEquals(listOf("Later", "Open", "Keep 14:00 for it"), labels(card))
        assertEquals(listOf("Later", "Open"), labels(frontOf(rows, null, slot.first)!!))
        fun with(vararg f: Pair<String, Any?>) = front(rows.copy(items = listOf(item("plan", "a", *f))))?.key
        assertEquals("chats", with("at" to slot.first))
        assertEquals("chats", with("at" to at("09:00", 23)))
        assertEquals("chats", with("at" to at("09:00"), "snoozed_until" to at("10:00")))
        assertEquals("chats", with("at" to at("09:00"), "status" to "done"))
        // Only the brief makes a task a card.
        assertNull(front(rows.copy(chats = emptyList(), briefs = emptyList())))
    }

    @Test fun theChatsOfTheBriefAreOneCardWhileMoreThanOneWaits() {
        val card = front(rows.copy(items = emptyList())) as Card.Chats
        assertEquals(listOf("c2", "c1"), card.chats.map { it.id })
        assertEquals("They can't go on without you.", sentenceOf(card, morning) { null })
        val words = CardWords("Gift cards and Online booking need you", "Two chats in bike-shop")
        assertEquals(words, cardWords(card, morning, false) { null })
        assertEquals("chat:c1", front(rows.copy(chats = chats.take(1), items = emptyList()))?.key)
    }

    @Test fun whatWasTappedInTheBriefIsOnTop() {
        assertEquals("chats", front(rows, Around(chosen = "chats"))?.key)
        assertEquals("task:work:plan", front(rows, Around(chosen = "gone"))?.key)
    }

    @Test fun theSheetHasWhatStillWaits() {
        fun view(r: CardRows, loading: Boolean = false) = briefView(r, cards(r), null, morning, loading)
        val things = view(rows) as BriefView.Things
        assertEquals(listOf("task:work:plan", "chats"), things.lines.map { it.key })
        val one = rows.copy(chats = chats.take(1), items = emptyList())
        val left = (view(one) as BriefView.Things).lines.single()
        assertEquals("Online booking waits for you", left.title)
        assertEquals("chat:c1", cardOf(left, cards(one)))
        assertEquals("chats", cardOf(things.lines[1], cards(rows)))
        val none = rows.copy(chats = emptyList(), items = emptyList())
        assertEquals(BriefView.Quiet("Nothing waits for you."), view(none))
        assertEquals(BriefView.Failed, view(none.copy(briefs = emptyList())))
        assertEquals(BriefView.Loading, view(none.copy(briefs = emptyList()), loading = true))
        val broken = work.copy(f = work.f + ("rows" to toJson("not json")))
        assertEquals(BriefView.Failed, view(none.copy(briefs = listOf(broken))))
    }

    @Test fun theSheetSaysWhatCouldNotBeRead() {
        val calendar = SetupRow("scan:calendar:work", "expired", "The work calendar needs you to sign in")
        val missing = "A meeting made since then is missing here."
        val read = "Your work calendar was last read yesterday at 17:00."
        assertEquals(read to missing, notRead(Card.Broken(calendar, at("17:00", 21)), morning))
        val slack = SetupRow("scan:slack", "failing", "The Slack scan failed: no answer")
        assertEquals("The Slack scan failed." to "No answer.", notRead(Card.Broken(slack), morning))
    }

    @Test fun onlyADayWithABriefOpensWithTheGreeting() {
        val early = newQuestion("Is it raining?", PERSONAL, at("07:00"), "early")
        val before = newQuestion("When is the training?", WORK, at("14:00", 21), "before")
        val home = brief(profile = PERSONAL)
        val slack = work.copy(id = "slack", f = work.f + ("kind" to toJson("slack")))
        val all = threadOf(listOf(early, before), emptyList(), null, listOf(work, home, slack))
        assertEquals(listOf("before", "morning:22", "early"), all.map { it.row.id })
        assertEquals(listOf(true, true, false), all.map { it.opensDay })
        assertEquals("Today 08:00", dayLine(all[1].at, morning))
        assertEquals(listOf(work, home), all[1].briefs)
        assertEquals(listOf("before", "early"), threadOf(listOf(early, before), emptyList(), null).map { it.row.id })
    }
}
