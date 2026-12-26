package no.pradhan.agentview.nativeapp.codex.meetings

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.search.parseQuery
import no.pradhan.agentview.nativeapp.codex.toJson
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime

// Runs shared/fixtures/meeting-find.json, as the desktop does.
class MeetingFindTest {
    private val f = Json.parseToJsonElement(File("../../shared/fixtures/meeting-find.json").readText()).jsonObject

    @Before fun zone() {
        codexZone = HomeFixture.zone
    }

    private fun JsonObject.s(k: String) = getValue(k).jsonPrimitive.content

    private fun list(v: JsonElement?) = v!!.jsonArray.map { it.jsonObject }

    private fun strings(v: JsonElement?): List<String?> = v!!.jsonArray.map { it.jsonPrimitive.contentOrNull }

    private fun at(text: String) = LocalDateTime.parse(text).atZone(codexZone).toInstant().toEpochMilli()

    private fun rows(table: String): List<Row> = list(f[table]).map { o ->
        val times = setOf("starts_at", "ends_at")
        val fields = o.mapValues { (k, v) -> if (k in times) toJson(at(v.jsonPrimitive.content)) else v }
        Row(table, o.s("id"), o.s("profile"), deleted = "deleted" in o, f = fields)
    }

    private val now by lazy { at(f.s("now")) }
    private val meetings by lazy { rows("meetings") }
    private val items by lazy { rows("items") }

    private fun filterOf(v: JsonElement?): HeldFilter =
        if (v is JsonArray) HeldFilter.of(strings(v).joinToString("/")) else HeldFilter.of(v!!.jsonPrimitive.content)

    @Test fun theMonthsAndTheirFold() {
        for (c in list(f["months"])) {
            val kept = keepMeetings(heldMeetings(meetings, now), items, filterOf(c["show"]), now)
            val months = byMonth(kept, now) { it.startsAt!! }
            val open = c.getValue("open").jsonPrimitive.int
            val expected = c.getValue("out").jsonArray.map {
                it.jsonArray[0].jsonPrimitive.content to strings(it.jsonArray[1])
            }
            assertEquals(c.s("name"), expected, months.take(open).map { m -> m.label to m.rows.map { it.id } })
            assertEquals(c.s("name"), c["fold"]!!.jsonPrimitive.contentOrNull, olderLabel(months, open))
        }
    }

    @Test fun whatASearchFindsAndWhy() {
        for (c in list(f["finds"])) {
            val heard = c.getValue("heard").jsonObject.mapValues { spotOf(it.value)!! }
            val got = findMeetings(meetings, items, filterOf(c["show"]), parseQuery(c.s("query")), heard, now)
            assertEquals(
                c.s("name"),
                c.getValue("out").jsonArray.map { strings(it) },
                got.map { listOf(it.meeting.id, it.why.line) }
            )
        }
    }

    @Test fun whatTheFilterSays() {
        for (c in list(f["labels"])) {
            val filter = filterOf(c["show"])
            val got = listOf(filter.label(now)) + listOf(1, 2, 0).map { filter.nothing(it, now) }
            assertEquals(listOf("label", "word", "words", "none").map { c.s(it) }, got)
            assertEquals(filter, HeldFilter.of(filter.code))
        }
        for (c in list(f["days"])) {
            val t = at(c.s("at"))
            assertEquals(listOf(c.s("short"), c.s("long")), listOf(shortDay(t, now), longDay(t, now)))
        }
    }

    @Test fun theLatestDecisions() {
        for (c in list(f["latest"])) {
            val waits = c["waits"]?.jsonPrimitive?.content
            val emptied = listOf("transcript", "summary", "decisions").associateWith { toJson("") }
            val all = meetings.map { if (it.id == waits) it.copy(f = it.f + emptied) else it }
            val t = at(c.s("now"))
            assertEquals(
                c.s("name"),
                c.getValue("out").jsonArray.map { strings(it) },
                latestLines(heldMeetings(all, t), t).map { listOf(it.made.name.lowercase(), it.meeting.id) }
            )
        }
    }

    @Test fun aLaterDecisionChangesAnEarlierOne() {
        val log = loggedDecisions(heldMeetings(meetings, now))
        val changed = log.mapNotNull { d ->
            d.newer?.let { listOf(d.meeting.id, d.text, it.meeting.id, it.text) }
        }
        assertEquals(f.getValue("changed").jsonArray.map { strings(it) }, changed)
        assertEquals(log.size, findDecisions(log, "").size)
        assertEquals(
            listOf("Start the rollout with twelve shops", "Start the rollout with ten shops"),
            findDecisions(log, "ada start").map { it.text }
        )
    }

    @Test fun thePageOfASeries() {
        val c = f.getValue("series").jsonObject
        val members = seriesMeetings(heldMeetings(meetings, now), WORK, c.s("title"), now)
        val next = nextInSeries(meetings, WORK, c.s("title"), now)
        assertEquals(c.s("rhythm"), rhythmOf(members, next))
        assertEquals(
            c.getValue("todos").jsonArray.map { strings(it) },
            seriesTodos(members, items).map { listOf(it.text, it.who) }
        )
        assertEquals(
            c.getValue("about").jsonArray.map { strings(it) },
            members.map { listOf(it.id, aboutMeeting(it)) }
        )
        for (n in list(f["names"])) assertEquals(n.s("out"), namesLine(strings(n["people"]).filterNotNull()))
    }

    @Test fun theDaysOfAFilterAreWholeDays() {
        val march = HeldFilter.Dates(LocalDate.of(2026, 3, 2), LocalDate.of(2026, 3, 20))
        val span = march.span(now)!!
        assertEquals(at("2026-03-02T00:00:00"), span.first)
        assertEquals(at("2026-03-21T00:00:00"), span.last + 1)
    }
}
