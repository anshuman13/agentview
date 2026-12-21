package no.pradhan.agentview.nativeapp.codex.meetings

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.item
import no.pradhan.agentview.nativeapp.codex.jobs.canRunNow
import no.pradhan.agentview.nativeapp.codex.jobs.describeSchedule
import no.pradhan.agentview.nativeapp.codex.jobs.isEnabled
import no.pradhan.agentview.nativeapp.codex.jobs.of
import no.pradhan.agentview.nativeapp.codex.parseRow
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.codex.wiki.archivedPages
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.newFact
import no.pradhan.agentview.nativeapp.codex.wiki.olderClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageClaims
import no.pradhan.agentview.nativeapp.codex.wiki.pageNeedsReview
import no.pradhan.agentview.nativeapp.codex.wiki.searchWiki
import no.pradhan.agentview.nativeapp.codex.wiki.sourcesOf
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

    @Test fun schedulesReadAsText() {
        assertEquals("Weekdays at 08:00", describeSchedule("weekdays 08:00"))
        assertEquals("Every hour", describeSchedule("hourly"))
        assertEquals("Mondays at 09:30", describeSchedule("weekly mon 9:30"))
        assertEquals("Every day at 07:00", describeSchedule("daily 07:00"))
        assertEquals("Once, Sun, 1 Nov at 20:38", describeSchedule("once 2026-11-01 20:38"))
        assertEquals("Cron */15 0-8 * * 1-5", describeSchedule("*/15 0-8 * * 1-5"))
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
