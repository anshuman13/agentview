package no.pradhan.agentview.nativeapp.codex.meetings

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.popRoute
import no.pradhan.agentview.nativeapp.app.pushRoute
import no.pradhan.agentview.nativeapp.app.routesOf
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.item
import no.pradhan.agentview.nativeapp.codex.jobs.JobState
import no.pradhan.agentview.nativeapp.codex.jobs.canRunNow
import no.pradhan.agentview.nativeapp.codex.jobs.describeSchedule
import no.pradhan.agentview.nativeapp.codex.jobs.isEnabled
import no.pradhan.agentview.nativeapp.codex.jobs.jobMeta
import no.pradhan.agentview.nativeapp.codex.jobs.jobState
import no.pradhan.agentview.nativeapp.codex.jobs.jobsOf
import no.pradhan.agentview.nativeapp.codex.jobs.of
import no.pradhan.agentview.nativeapp.codex.jobs.runMeta
import no.pradhan.agentview.nativeapp.codex.jobs.runTime
import no.pradhan.agentview.nativeapp.codex.jobs.runsByJob
import no.pradhan.agentview.nativeapp.codex.jobs.runsOf
import no.pradhan.agentview.nativeapp.codex.overview.SyncPaused
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.codex.parseRow
import no.pradhan.agentview.nativeapp.codex.rowToChange
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.codex.wiki.WikiCardSummary
import no.pradhan.agentview.nativeapp.codex.wiki.archivedPages
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.memoryPage
import no.pradhan.agentview.nativeapp.codex.wiki.newFact
import no.pradhan.agentview.nativeapp.codex.wiki.olderClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageNeedsReview
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.codex.wiki.searchWiki
import no.pradhan.agentview.nativeapp.codex.wiki.sourcesOf
import no.pradhan.agentview.nativeapp.codex.wiki.statsByPage
import no.pradhan.agentview.nativeapp.codex.wiki.wikiCardSummary
import no.pradhan.agentview.nativeapp.codex.wiki.wikiSections
import no.pradhan.agentview.nativeapp.net.Queued
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

private fun at(d: Int, h: Int, mi: Int = 0, m: Int = 11) = ZonedDateTime.of(
    2026,
    m,
    d,
    h,
    mi,
    0,
    0,
    ZoneId.of("UTC")
).toInstant().toEpochMilli()

private fun row(table: String, id: String, profile: String = WORK, vararg v: Pair<String, Any?>): Row {
    val f = SYNCED_FIELDS.getValue(table).associateWith { JsonNull as JsonElement }.toMutableMap()
    for ((k, x) in v) f[k] = toJson(x)
    return Row(table, id, profile, updatedAt = NOW - 1000, f = f)
}

private fun act(id: String, status: String, meeting: String, vararg v: Pair<String, Any?>) = item(
    id,
    status,
    null,
    WORK,
    "meeting_id" to meeting,
    *v
)

private fun meeting(
    id: String,
    title: String,
    start: Long,
    end: Long = start + 3_600_000,
    vararg v: Pair<String, Any?>
) =
    row("meetings", id, WORK, "title" to title, "starts_at" to start, "ends_at" to end, *v)

private fun fact(
    id: String,
    text: String,
    page: String? = "p1",
    heading: String? = "Rules",
    vararg v: Pair<String, Any?>
) =
    row(
        "facts", id, WORK, "text" to text, "page_id" to page, "heading" to heading, "state" to "live",
        "at" to NOW - 1000, *v
    )

class MeetingsWikiTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun pastMeetingsGroupByDayNewestDayFirst() {
        val a = meeting(
            "cal:a",
            "Standup",
            at(7, 8)
        )
        val b = meeting("cal:b", "Review", at(7, 9))
        val c = meeting("cal:c", "Retro", at(5, 14))
        val future = meeting("cal:f", "Later", at(8, 9))
        val g = groupMeetings(listOf(c, b, a, future), NOW)
        assertEquals(listOf("Today", "Thu, 5 Nov"), g.map { it.label })
        assertEquals(listOf("Standup", "Review"), g[0].rows.map { it.title })
    }

    @Test fun meetingDaysSplitTodayTheWeekAndEarlier() {
        val ended = meeting("cal:e", "Done", at(7, 8))
        val running = meeting("cal:r", "Now", at(7, 10))
        val tomorrow = meeting("cal:t", "Tomorrow", at(8, 9))
        val far = meeting("cal:z", "Far", at(20, 9))
        val before = meeting("cal:b", "Before", at(6, 9))
        val d = meetingDays(listOf(ended, running, tomorrow, far, before), NOW)
        assertEquals(listOf("Done", "Now"), d.today.map { it.title })
        assertEquals(listOf("Tomorrow"), d.week.map { it.title })
        assertEquals(listOf("Before"), d.earlier.map { it.title })
    }

    @Test fun onlyStartedCalendarMeetingsAreReadable() {
        val past = at(6, 9)
        assertEquals(false, readable(meeting("manual", "Notes", past), NOW))
        assertEquals(false, readable(meeting("cal:a", "x", at(7, 12)), NOW))
        assertEquals(true, readable(meeting("cal:a", "x", past, past + 1), NOW))
        assertEquals("Read now", readLabel(MState.Waiting))
        assertEquals("Retry", readLabel(MState.Missing))
        assertEquals(null, readLabel(MState.Done))
    }

    @Test fun meetingStateFollowsTheCalendarAndTranscript() {
        assertEquals(MState.Manual, meetingState(meeting("manual", "Notes", at(7, 9)), NOW))
        assertEquals(MState.Upcoming, meetingState(meeting("cal:a", "x", at(7, 12)), NOW))
        assertEquals(MState.Live, meetingState(meeting("cal:a", "x", at(7, 10)), NOW))
        val past = at(6, 9)
        assertEquals(MState.Waiting, meetingState(meeting("cal:a", "x", past, past + 1, "people" to "[\"A\"]"), NOW))
        assertEquals(MState.Done, meetingState(meeting("cal:a", "x", past, past + 1, "transcript" to "done"), NOW))
        assertEquals(MState.Done, meetingState(meeting("cal:a", "x", past, past + 1, "summary" to "ok"), NOW))
        assertEquals(
            MState.Missing,
            meetingState(meeting("cal:a", "x", past, past + 1, "transcript" to "missing"), NOW)
        )
        assertEquals(MState.Manual, meetingState(meeting("cal:a", "x", past, past + 1, "people" to "[]"), NOW))
    }

    @Test fun chipsNarrowThePastMeetings() {
        val mine = meeting(
            "cal:a",
            "Weekly sync 12",
            at(2, 9),
            at(2, 10),
            "organizer_me" to 1,
            "people" to "[\"Ann\",\"Bob\"]",
            "transcript" to "done"
        )
        val other = meeting(
            "cal:b",
            "Weekly sync 13",
            at(3, 9),
            at(3, 10),
            "people" to "[\"Ann\",\"Bob\"]",
            "transcript" to "missing"
        )
        val single = meeting("cal:c", "One off", at(4, 9), at(4, 10), "people" to "[\"Zed\"]", "transcript" to "done")
        val all = listOf(mine, other, single)
        val task = act("t1", "open", "cal:c")
        assertEquals(listOf("cal:a"), filterMeetings(all, emptyList(), setOf("Mine"), NOW).map { it.id })
        assertEquals(listOf("cal:b"), filterMeetings(all, emptyList(), setOf("Not recorded"), NOW).map { it.id })
        assertEquals(listOf("cal:c"), filterMeetings(all, listOf(task), setOf("With actions"), NOW).map { it.id })
        assertEquals(listOf("cal:a", "cal:b"), filterMeetings(all, emptyList(), setOf("Series"), NOW).map { it.id })
        assertEquals(3, filterMeetings(all, emptyList(), emptySet(), NOW).size)
        assertEquals("weekly sync", seriesTitle("Weekly sync #12 (5 Nov)"))
    }

    @Test fun searchCoversTitlePeopleSummaryAndDecisions() {
        val a = meeting(
            "cal:a",
            "Budget",
            at(2, 9),
            v = arrayOf("summary" to "We agreed on hiring", "people" to "[\"Ann Lee\"]")
        )
        val b = meeting("cal:b", "Other", at(2, 9), v = arrayOf("decisions" to "[\"Ship friday\"]"))
        assertEquals(listOf("cal:a"), searchMeetings(listOf(a, b), "hiring agreed").map { it.id })
        assertEquals(listOf("cal:b"), searchMeetings(listOf(a, b), "friday").map { it.id })
        assertEquals(listOf("cal:a"), searchMeetings(listOf(a, b), "ann").map { it.id })
        assertEquals(2, searchMeetings(listOf(a, b), "").size)
    }

    @Test fun searchRanksTitleThenNotesThenTranscript() {
        val notes = meeting("cal:n", "Sync", at(2, 9), v = arrayOf("notes" to "Budget for Q3"))
        val title = meeting("cal:t", "Budget review", at(2, 10))
        val said = meeting("cal:s", "Standup", at(2, 11))
        val all = listOf(notes, said, title)
        val keys = setOf("${said.profile}:${said.id}", "${title.profile}:${title.id}")
        assertEquals(listOf("cal:t", "cal:n", "cal:s"), searchMeetings(all, "budget", keys, NOW).map { it.id })
        assertEquals(listOf("cal:t", "cal:n"), searchMeetings(all, "budget", emptySet(), NOW).map { it.id })
    }

    @Test fun searchHonoursAtPerson() {
        val a = meeting("cal:a", "Budget review", at(6, 9), v = arrayOf("people" to "Mira Holm, Ola"))
        val b = meeting("cal:b", "Mira 1:1", at(5, 9), v = arrayOf("people" to "Ola"))
        val c = meeting("cal:c", "Sync", at(4, 9), v = arrayOf("people" to "Ola"))
        val d = meeting("cal:d", "Standup", at(3, 9), v = arrayOf("people" to "Mira Holm"))
        val all = listOf(a, b, c, d)
        val keys = setOf("${c.profile}:${c.id}", "${d.profile}:${d.id}")
        assertEquals(listOf("cal:a", "cal:d"), searchMeetings(all, "@mira", keys, NOW).map { it.id })
        assertEquals(listOf("cal:a", "cal:d"), searchMeetings(all, "@mira budget", keys, NOW).map { it.id })
        assertEquals(listOf("cal:a", "cal:c", "cal:d"), searchMeetings(all, "budget", keys, NOW).map { it.id })
    }

    @Test fun transcriptHitRowShowsSaidText() {
        val title = meeting("cal:t", "Budget review", at(2, 10))
        val said = meeting("cal:s", "Standup", at(2, 11))
        val hits = saidByKey(listOf(TranscriptHit(said.profile, said.id, "...the budget is tight...")))
        assertEquals(meetingMeta(title, NOW, true), meetingRowMeta(title, NOW, true, hits[title.key]))
        assertEquals("...the budget is tight...", meetingRowMeta(said, NOW, true, hits[said.key]))
    }

    @Test fun searchRowMarksPlainWordsAndOpensSaidAtQuery() {
        assertEquals("budget plan", meetingSearchWords(" budget #x @ann plan "))
        assertEquals("budget", meetingRowOpenAt("...the budget...", "budget #x"))
        assertEquals(null, meetingRowOpenAt(null, "budget"))
        assertEquals(null, meetingRowOpenAt("...", "#x"))
    }

    @Test fun pageMetaAndActionCounts() {
        val m = meeting(
            "cal:a",
            "Sync",
            at(7, 9),
            at(7, 9, 30),
            "room" to "Big room",
            "people" to "[\"A\",\"B\"]",
            "recorded_ms" to 1_800_000
        )
        assertEquals("Sat 09:00-09:30 · Big room · 2 people · Recorded 30 min", pageMeta(m))
        val items = listOf(
            act("1", "open", "cal:a"),
            act("2", "done", "cal:a"),
            act("3", "suggested", "cal:a"),
            act("4", "dismissed", "cal:a"),
            act("5", "open", "cal:other"),
            act("6", "open", "cal:a", "assignee" to "Bob"),
        )
        val c = actionCount(items, m)
        assertEquals(listOf(2, 1, 1, 0, 1), listOf(c.total, c.done, c.review, c.unassigned, c.dismissed))
    }

    @Test fun decisionLogAndSolo() {
        val a = meeting("cal:a", "A", at(2, 9), v = arrayOf("decisions" to "[\"One\",\" \",\"Two\"]"))
        val b = meeting("cal:b", "B", at(4, 9), v = arrayOf("decisions" to "[\"Three\"]"))
        assertEquals(listOf("Three", "One", "Two"), decisionLog(listOf(a, b)).map { it.text })
        assertTrue(isSolo(meeting("cal:s", "Lunch", at(2, 9), v = arrayOf("people" to "[]"))))
        assertEquals(emptyList<String>(), jsonList("not json"))
    }

    @Test fun waitingGroupsByPersonAndNudges() {
        val a = item(
            "a",
            "open",
            null,
            WORK,
            "title" to "Waiting on Anna Berg: the contract"
        ).copy(updatedAt = NOW - 5 * DAY_MS)
        val b = item(
            "b",
            "open",
            null,
            WORK,
            "title" to "Review budget",
            "people" to "anna berg, Bo",
            "text" to "waiting for numbers"
        ).copy(updatedAt = NOW - 2 * DAY_MS)
        val done = item("c", "done", null, WORK, "title" to "Waiting on Carl: x")
        val mail = Row(
            "briefs",
            "m",
            WORK,
            f = mapOf(
                "kind" to JsonPrimitive("waiting"),
                "text" to JsonPrimitive(
                    "[{\"thread\":\"t\",\"url\":\"https://x.test\",\"to\":\"Dee\",\"subject\":\"Quote\"," +
                        "\"sent_at\":${NOW - DAY_MS}}]"
                )
            )
        )
        val g = waitingByPerson(listOf(a, b, done), listOf(mail), null, NOW)
        assertEquals(listOf("Anna Berg", "Dee"), g.map { it.name })
        assertEquals(listOf("the contract" to 5, "Review budget" to 2), g[0].rows.map { it.title to it.days })
        assertEquals(listOf(true, false), g[0].rows.map { it.late })
        assertEquals("https://x.test", g[1].rows[0].url)
        assertEquals(
            "Hi Anna, a quick nudge on the contract; Review budget. Any update when you have a moment? Thanks!",
            nudgeText(g[0])
        )
    }

    @Test fun unansweredTrimsSubjectsAndDropsBlankOnes() {
        val mail = Row(
            "briefs",
            "m",
            WORK,
            f = mapOf(
                "kind" to JsonPrimitive("waiting"),
                "text" to JsonPrimitive(
                    "[{\"thread\":\"t1\",\"to\":\"ana\",\"subject\":\" Budget Q1 \"}," +
                        "{\"thread\":\"t2\",\"to\":\"ana\",\"subject\":\"  \"}]"
                )
            )
        )
        assertEquals(listOf("Budget Q1"), unanswered(listOf(mail)).map { it.subject })
    }

    @Test fun unansweredTrimsRecipientSoMailGroupsWithTasks() {
        val a = item("a", "open", null, WORK, "title" to "waiting on Ana: contract").copy(updatedAt = NOW)
        val mail = Row(
            "briefs",
            "m",
            WORK,
            f = mapOf(
                "kind" to JsonPrimitive("waiting"),
                "text" to JsonPrimitive(
                    "[{\"thread\":\"t\",\"to\":\" Ana \",\"subject\":\"Budget\",\"sent_at\":${NOW - DAY_MS}}]"
                )
            )
        )
        val g = waitingByPerson(listOf(a), listOf(mail), null, NOW)
        assertEquals(listOf("Ana"), g.map { it.name })
        assertTrue(nudgeText(g[0]).startsWith("Hi Ana,"))
    }

    @Test fun waitingStripsTheShownFirstLineOfATextOnlyTask() {
        val a = item(
            "a",
            "open",
            null,
            WORK,
            "title" to null,
            "text" to "Waiting on Ada: the deck\nsent Monday",
            "people" to "Ada"
        )
        val g = waitingByPerson(listOf(a), emptyList(), null, NOW)
        assertEquals(listOf("Ada" to listOf("the deck")), g.map { it.name to it.rows.map { r -> r.title } })
        assertEquals("Hi Ada, a quick nudge on the deck. Any update when you have a moment? Thanks!", nudgeText(g[0]))
    }

    @Test fun waitingFindsThePersonInTheShownFirstLineOfATextOnlyTask() {
        val a = item("a", "open", null, WORK, "title" to null, "text" to "Waiting on Sara: contract\nsent Monday")
        val g = waitingByPerson(listOf(a), emptyList(), null, NOW)
        assertEquals(listOf("Sara" to listOf("contract")), g.map { it.name to it.rows.map { r -> r.title } })
    }

    private fun mail(n: Int) = List(n) { Unanswered("t$it", "u$it", "Ada", "m$it") }
    private fun inbox(
        dm: Row? = null,
        asks: List<Row> = emptyList(),
        promises: List<Row> = emptyList(),
        mail: List<Unanswered> = emptyList()
    ) = PersonInbox(dm, asks, promises, mail)

    @Test fun betweenOrdersPromisesAsksAndMailCappedAtFive() {
        val rows = betweenRows(
            inbox(
                promises = listOf(item("said:1", extra = arrayOf("title" to "p"))),
                asks = listOf(item("a", extra = arrayOf("title" to "a"))),
                mail = mail(5)
            ),
            "Ada"
        )
        assertEquals(listOf("p", "a", "m0", "m1", "m2"), rows.map { it.title })
        assertEquals(listOf("You told Ada", "Ada asked you", "Waiting on Ada"), rows.take(3).map { it.meta })
    }

    @Test fun betweenKeepsTheDmThreadAsTheFifthRow() {
        val dm = Row(
            "chats",
            "d",
            WORK,
            f = mapOf("summary" to JsonPrimitive("line one\nline two"), "url" to JsonPrimitive("https://slack/x"))
        )
        val rows = betweenRows(inbox(dm = dm, mail = mail(6)), "Ada")
        assertEquals(listOf("m0", "m1", "m2", "m3", "Slack DM"), rows.map { it.title })
        assertEquals("line one" to "https://slack/x", rows[4].meta to rows[4].url)
        assertEquals(emptyList<Between>(), betweenRows(inbox(), "Ada"))
    }

    @Test fun betweenNamesATextOnlyPromiseByItsFirstLine() {
        val rows = betweenRows(
            inbox(
                promises = listOf(item("said:1", extra = arrayOf("title" to null, "text" to "Send the deck\nto Ada")))
            ),
            "Ada"
        )
        assertEquals("Send the deck", rows[0].title)
    }

    @Test fun personInboxSplitsAsksFromPromisesByName() {
        val ask = item("a", extra = arrayOf("source" to "slack", "people" to "Ada Lovelace · DM"))
        val said = item("said:1", extra = arrayOf("source" to "slack", "people" to "Ada Lovelace"))
        val other = item("b", extra = arrayOf("source" to "gmail", "people" to "Grace Hopper"))
        val plain = item("c", extra = arrayOf("people" to "Ada Lovelace"))
        val i = personInbox("Ada Lovelace", listOf(ask, said, other, plain), emptyList(), emptyList())
        assertEquals(listOf("a"), i.asks.map { it.id })
        assertEquals(listOf("said:1"), i.promises.map { it.id })
    }

    @Test fun peopleNamesMatchByEmailOrName() {
        assertEquals("Anna Berg", displayName("anna.berg@example.com"))
        assertTrue(sameName("Anna Berg", "anna.berg@example.com"))
        val a = meeting(
            "cal:a",
            "A",
            at(2, 9),
            v = arrayOf(
                "people" to "[\"anna.berg@example.com\",\"Bob\"]",
                "others" to "[{\"who\":\"Anna Berg\",\"what\":\"Send slides\"}]"
            )
        )
        val b = meeting("cal:b", "B", at(4, 9), v = arrayOf("people" to "[\"Anna Berg\"]"))
        assertEquals(listOf("B", "A"), meetingsWith(listOf(a, b), "anna.berg@example.com").map { it.title })
        assertEquals("Anna Berg", nameOf(listOf(a, b), "anna.berg@example.com"))
        assertEquals(listOf("Send slides"), commitmentsOf(listOf(a, b), "Anna Berg").map { it.what })
    }

    @Test fun prepFindsEarlierMeetingsAndClaims() {
        val earlier = meeting(
            "cal:old",
            "Planning",
            at(2, 9),
            v = arrayOf("people" to "[\"Ann\"]", "decisions" to "[\"Use Kotlin\"]")
        )
        val next = meeting("cal:new", "Planning", at(9, 9), v = arrayOf("people" to "[\"Ann\"]"))
        val items = listOf(
            act("1", "open", "cal:old"),
            item("2", "open", null, WORK, "title" to "Ping Ann about budget")
        )
        val prior = priorWith(next, listOf(earlier, next), items)
        assertEquals(listOf("cal:old"), prior.map { it.meeting.id })
        assertEquals(listOf("Use Kotlin"), prior[0].decisions)
        assertEquals(1, prior[0].open.size)
        val brief = briefFor(next, items, listOf(fact("f1", "Ann owns the budget"), fact("f2", "Unrelated")))
        assertEquals(listOf("Ann"), brief.tasks.map { it.first })
        assertEquals(listOf("f1"), brief.claims.map { it.id })
        assertEquals(
            listOf("f1"),
            claimsMentioning(listOf(fact("f1", "Ann owns the budget"), fact("f2", "Unrelated")), "ann").map { it.id }
        )
    }

    @Test fun takeNotesBuildsAManualMeeting() {
        val n = newNotes(PERSONAL, NOW, "n1")
        assertEquals(MState.Manual, meetingState(n, NOW + 60_000))
        assertEquals("Notes", n.title)
        assertEquals(NOW, n.startsAt)
        assertTrue(n.dirty)
        assertEquals(
            setOf("title", "starts_at", "notes"),
            rowToChange(n)["field_times"]!!.let { (it as kotlinx.serialization.json.JsonObject).keys }
        )
    }

    @Test fun wikiSectionsFollowTheFixedOrder() {
        val pages = listOf(
            row("pages", "a", WORK, "title" to "Zed", "section" to "Domain"),
            row("pages", "b", WORK, "title" to "Orca", "section" to "Teams", "sort" to 2),
            row("pages", "c", WORK, "title" to "First", "section" to "Teams", "sort" to 1),
            row("pages", "o", WORK, "title" to "Over", "section" to "overview"),
            row("pages", "r", WORK, "title" to "Gone", "section" to "Teams", "state" to "retired"),
            row("pages", "n", WORK, "title" to "Loose"),
        )
        val s = wikiSections(pages)
        assertEquals(listOf("Teams", "Domain", "Pages"), s.map { it.name })
        assertEquals(listOf("First", "Orca"), s[0].pages.map { it.title })
    }

    @Test fun archivedPagesAreRetiredNotDeletedNewestFirst() {
        val pages = listOf(
            row("pages", "a", WORK, "state" to "retired").copy(updatedAt = 1),
            row("pages", "b", WORK, "state" to "retired").copy(updatedAt = 3),
            row("pages", "c", WORK, "state" to "retired").copy(deleted = true),
            row("pages", "d", WORK),
            row("pages", "e", WORK, "state" to "proposed"),
        )
        assertEquals(listOf("b", "a"), archivedPages(pages).map { it.id })
    }

    @Test fun pageClaimsGroupByHeadingAndKeepReplacedOnes() {
        val old = fact("f1", "Old rule", "p1", "Rules", "superseded_by" to "f2", "at" to NOW - 5000)
        val cur = fact("f2", "New rule", "p1", "Rules", "at" to NOW - 4000)
        val other = fact("f3", "A note", "p1", null, "at" to NOW - 100)
        val elsewhere = fact("f4", "Other page", "p2")
        val proposed = fact("f5", "Maybe", "p1", "Rules", "state" to "proposed", "at" to NOW - 3000)
        val g = pageClaims(listOf(old, cur, other, elsewhere, proposed), "p1", NOW)
        assertEquals(listOf("Notes", "Rules"), g.map { it.heading })
        val rules = g[1].claims
        assertEquals(listOf("f5", "f2"), rules.map { it.fact.id })
        assertEquals(listOf("f1"), rules[1].old.map { it.id })
        assertEquals(2, statsByPage(listOf(old, cur, other, elsewhere))["p1"]!!.claims)
    }

    @Test fun memoryHoldsClaimsWithNoPage() {
        val loose = fact("f1", "Prefers short replies", null, null, "at" to NOW - 500)
        val retired = fact("f2", "Retired", null, null, "state" to "retired", "at" to NOW - 100)
        val proposed = fact("f3", "Maybe", null, null, "state" to "proposed", "at" to NOW - 50)
        val paged = fact("f4", "On a page", "p1", "Rules", "at" to NOW - 10)
        val facts = listOf(loose, retired, proposed, paged)
        assertEquals(1, statsByPage(facts)[null]!!.claims)
        assertEquals(NOW - 500, memoryPage(facts).updatedAt)
        assertEquals("Memory", memoryPage(facts).title)
        assertEquals(
            listOf("f1", "f3"),
            pageClaims(facts, null, NOW).flatMap { g -> g.claims.map { it.fact.id } }.sorted()
        )
        assertEquals("wiki:memory#f1", claimRoute(loose))
        assertEquals("wiki:work:p1#f4", claimRoute(paged))
    }

    @Test fun oldAndRetiredClaimsMoveToOlder() {
        val ancient = fact("f1", "Ancient", "p1", "Rules", "at" to NOW - 100 * DAY_MS)
        val retired = fact("f2", "Retired", "p1", "Rules", "state" to "retired")
        val fresh = fact("f3", "Fresh")
        val facts = listOf(ancient, retired, fresh)
        assertEquals(listOf("f3"), pageClaims(facts, "p1", NOW).flatMap { g -> g.claims.map { it.fact.id } })
        assertEquals(listOf("f2", "f1").sorted(), olderClaims(facts, "p1", NOW).map { it.id }.sorted())
    }

    @Test fun claimsReadSourcesAndContests() {
        val f = fact(
            "f1",
            "x",
            v = arrayOf(
                "sources" to "[{\"kind\":\"slack\",\"label\":\"#team\",\"url\":\"https://s\"}]",
                "contested" to "{\"by\":\"you\",\"at\":123,\"note\":\"stale\"}"
            )
        )
        assertEquals(listOf("#team"), sourcesOf(f).map { it.label })
        assertEquals("stale", contestOf(f)!!.note)
        assertEquals(123L, contestOf(f)!!.at)
        assertNull(contestOf(fact("f2", "y")))
        assertEquals(listOf("f1"), searchWiki(emptyList(), listOf(f), "team").claims.map { it.id })
        assertTrue(pageNeedsReview(row("pages", "p1", WORK, "state" to "proposed"), emptyList()))
        assertFalse(pageNeedsReview(row("pages", "p1"), emptyList()))
    }

    @Test fun wikiSearchRanksTitleHitsFirstAndMarksPlainWords() {
        val summaryHit = row(
            "pages",
            "s",
            WORK,
            "title" to "Payments",
            "summary" to "The rollout plan for cards"
        ).copy(updatedAt = NOW)
        val titleHit = row("pages", "t", WORK, "title" to "Rollout", "summary" to "Steps").copy(updatedAt = NOW - 5000)
        val labelHit = fact(
            "n",
            "Cards ship",
            v = arrayOf("sources" to "[{\"kind\":\"linear\",\"label\":\"rollout\"}]", "at" to NOW)
        )
        val textHit = fact("o", "The rollout is done", v = arrayOf("at" to NOW - 5000))
        val r = searchWiki(listOf(summaryHit, titleHit), listOf(labelHit, textHit), "rollout")
        assertEquals(listOf("t", "s"), r.pages.map { it.id })
        assertEquals(listOf("o", "n"), r.claims.map { it.id })
        assertEquals(WikiCardSummary("Steps", false), wikiCardSummary(titleHit, "rollout"))
        assertEquals(WikiCardSummary("The rollout plan for cards", true), wikiCardSummary(summaryHit, "rollout"))
    }

    @Test fun schedulesReadAsText() {
        assertEquals("Weekdays at 08:00", describeSchedule("weekdays 08:00"))
        assertEquals("Every hour", describeSchedule("hourly"))
        assertEquals("Mondays at 09:30", describeSchedule("weekly mon 9:30"))
        assertEquals("Every day at 07:00", describeSchedule("daily 07:00"))
        assertEquals("Once, Sun, 1 Nov at 20:38", describeSchedule("once 2026-11-01 20:38"))
        assertEquals("Cron */15 0-8 * * 1-5", describeSchedule("*/15 0-8 * * 1-5"))
    }

    @Test fun jobStatesAndRuns() {
        val job = row("jobs", "j1", WORK, "name" to "Digest", "enabled" to 1, "schedule" to "hourly")
        fun run(
            id: String,
            status: String,
            start: Long
        ) = row(
            "runs",
            id,
            WORK,
            "job_id" to "j1",
            "status" to status,
            "started_at" to start,
            "finished_at" to start + 65_000,
            "cost" to 0.5
        )
        assertNull(jobState(job, emptyList(), NOW))
        assertEquals(JobState.Running, jobState(job, listOf(run("r", "running", NOW)), NOW))
        assertEquals(JobState.Failed, jobState(job, listOf(run("r", "error", NOW - 5000)), NOW))
        assertEquals(JobState.Off, jobState(row("jobs", "j2", WORK, "enabled" to 0), emptyList(), NOW))
        val queued = row("jobs", "j3", WORK, "enabled" to 1, "next_run_at" to NOW - 1)
        assertEquals(JobState.Queued, jobState(queued, emptyList(), NOW))
        assertEquals(listOf("new", "old"), runsOf(listOf(run("old", "ok", 1), run("new", "ok", 2)), job).map { it.id })
        assertEquals(
            listOf("new", "old"),
            runsByJob(listOf(run("old", "ok", 1), run("new", "ok", 2))).of(job).map { it.id }
        )
        assertEquals("1 min 5 s · $0.50", runMeta(run("r", "ok", NOW)))
        assertEquals("today ${clock(NOW)}", runTime(run("r", "ok", NOW), NOW))
        assertEquals("Every hour", jobMeta(job, emptyList(), emptyList(), NOW))
        val held = listOf(SyncPaused("jobs:work", NOW + 60_000))
        assertEquals(
            "Every hour · Usage limit until ${clock(NOW + 60_000)}",
            jobMeta(
                row("jobs", "j4", WORK, "enabled" to 1, "schedule" to "hourly", "next_run_at" to NOW - 1),
                emptyList(),
                held,
                NOW
            )
        )
        assertEquals("Every hour", jobMeta(job, emptyList(), held, NOW))
    }

    @Test fun runNowIsOffWhileRunningQueuedOrBlank() {
        val job = row("jobs", "j1", WORK, "enabled" to 1, "prompt" to "Digest")
        fun run(status: String) = row("runs", "r", WORK, "job_id" to "j1", "status" to status, "started_at" to NOW)
        assertTrue(canRunNow(job, emptyList(), NOW))
        assertTrue(canRunNow(job, listOf(run("ok")), NOW))
        assertFalse(canRunNow(job, listOf(run("running")), NOW))
        assertFalse(
            canRunNow(row("jobs", "j4", WORK, "prompt" to "Digest", "next_run_at" to NOW - 1), emptyList(), NOW)
        )
        assertFalse(canRunNow(row("jobs", "j2", WORK, "prompt" to "  "), emptyList(), NOW))
        assertFalse(canRunNow(row("jobs", "j3", WORK), emptyList(), NOW))
    }

    @Test fun jobsListSortsByNameAndFiltersProfile() {
        val a = row(
            "jobs",
            "a",
            WORK,
            "name" to "Beta"
        )
        val b = row(
            "jobs",
            "b",
            PERSONAL,
            "name" to "alpha"
        )
        val gone = row("jobs", "c", WORK, "name" to "x").copy(deleted = true)
        assertEquals(listOf("alpha", "Beta"), jobsOf(listOf(a, b, gone), null).map { it.str("name") })
        assertEquals(listOf("Beta"), jobsOf(listOf(a, b), WORK).map { it.str("name") })
    }

    @Test fun routesNestAndPop() {
        var t = ""
        t = pushRoute(t, "meetings")
        t = pushRoute(t, "meeting:work:cal:x")
        assertEquals(listOf("meetings", "meeting:work:cal:x"), routesOf(t))
        t = popRoute(t)
        assertEquals(listOf("meetings"), routesOf(t))
        assertEquals(emptyList<String>(), routesOf(popRoute(t)))
    }

    @Test fun aNewClaimIsTimedLikeTheWebOne() {
        val f = newFact("  Use bun ", null, WORK, 7, "live", """[{"kind":"chat","label":"Importer · app"}]""", "c1")!!
        assertEquals("Use bun", f.str("text"))
        assertEquals("live", f.str("state"))
        assertEquals("you", f.str("added_by"))
        assertEquals(null, f.str("page_id"))
        assertEquals(listOf("Importer · app"), sourcesOf(f).map { it.label })
        assertEquals("chat", sourcesOf(f).single().kind)
        assertEquals(setOf("text", "page_id", "at", "state", "added_by", "sources"), f.times.keys)
        assertTrue(f.dirty)
        assertEquals("proposed", newFact("Loose", null, PERSONAL, 7)!!.str("state"))
        assertNull(newFact("  ", null, WORK, 7))
    }

    @Test fun aProposalTakesThePageProfileElseTheFilter() {
        val page = newFact("p", null, PERSONAL, 1)!!
        assertEquals(PERSONAL, proposalProfile(page, WORK))
        assertEquals(PERSONAL, proposalProfile(null, PERSONAL))
        assertEquals(WORK, proposalProfile(null, null))
    }

    @Test fun theStoreKeepsWikiAndJobRows() {
        val body = """{"table":"jobs","id":"j","profile":"work","deleted":false,"updated_at":5,"version":1,""" +
            """"fields":{"name":"Digest","enabled":1},"field_times":{"name":5,"enabled":5}}"""
        val r = parseRow(
            kotlinx.serialization.json.Json.parseToJsonElement(body) as kotlinx.serialization.json.JsonObject
        )!!
        assertTrue(isEnabled(r))
        val off = edited(r, mapOf("enabled" to 0, "next_run_at" to null), NOW)
        assertFalse(isEnabled(off))
        assertTrue(off.dirty)
    }
}
