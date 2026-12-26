package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.askedUnder
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.toAsk
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

// shared/fixtures/home-first.json, home-day.json and morning-brief.json, which the desktop app runs too.
class HomeCasesTest {
    private lateinit var zone: ZoneId

    @Test fun whoIsAskedFirst() {
        val f = fixture("ask-first")
        val now = f.getValue("now").time
        for (c in f.rows("cases")) {
            val at = c["at"]?.let { mapOf("at" to JsonPrimitive(it.time)) }.orEmpty()
            val ask = JsonPrimitive(JsonObject(f.getValue("ask").jsonObject + at).toString())
            val fields = f.getValue("row").jsonObject + ("ask_first" to ask) + c.getValue("row").jsonObject
            val row = Row("items", fields.getValue("id").text, fields.getValue("profile").text, f = fields)
            val reply = c.getValue("reply").text
            val name = c.getValue("name").text
            assertEquals(name, c.getValue("button").jsonPrimitive.contentOrNull, toAsk(row, reply)?.label)
            assertEquals(name, c.getValue("line").jsonPrimitive.contentOrNull, askedUnder(row, reply, now))
        }
    }

    @Before fun fixZone() {
        zone = codexZone
        codexZone = HomeFixture.zone
    }

    @After fun restoreZone() {
        codexZone = zone
    }

    private fun fixture(name: String) =
        Json.parseToJsonElement(File("../../shared/fixtures/$name.json").readText()).jsonObject

    private val JsonElement.text get() = jsonPrimitive.content
    private val JsonElement.time
        get() = LocalDateTime.parse(text).atZone(HomeFixture.zone).toInstant().toEpochMilli()

    private fun JsonObject.list(k: String) = (this[k] as? JsonArray).orEmpty()
    private fun JsonObject.rows(k: String) = list(k).map { it.jsonObject }
    private fun JsonObject.on(k: String) = this[k]?.text == "true"

    private fun waiting(c: JsonObject) = Waiting(
        c.on("offline"),
        c.on("full"),
        c.list("connections").map { it.text },
        c.rows("meetings").map {
            val (starts, ends) = it.getValue("starts").time to it.getValue("ends").time
            Meet(it.getValue("key").text, starts, ends, it.on("link"), it.on("joined"))
        },
        c.rows("needs").map { n ->
            val kind = NeedKind.entries.first { it.name.lowercase() == n.getValue("kind").text }
            val at = n.getValue("at").jsonPrimitive.long
            Waiter(n.getValue("key").text, kind, at, n["by"]?.time, n["follows"]?.text, n["brief"]?.jsonPrimitive?.int)
        },
        c["away"]?.jsonObject.orEmpty().mapValues { it.value.time }
    )

    @Test fun whatStandsFirst() {
        val f = fixture("home-first")
        for (c in f.rows("cases")) {
            val name = c.getValue("name").text
            val got = firstOf(waiting(c), f.getValue("now").time)
            assertEquals(name, c.getValue("out").jsonPrimitive.contentOrNull, got.firstOrNull())
            if ("order" in c) assertEquals(name, c.list("order").map { it.text }, got)
        }
    }

    @Test fun untilWhenItCanBePutOff() {
        for (c in fixture("home-first").rows("later")) {
            val want = c.list("out").map { it.jsonArray[0].text to it.jsonArray[1].time }
            assertEquals(c.toString(), want, laterTimes(c.getValue("now").time, c["by"]?.time))
        }
    }

    @Test fun whenAThingComesUp() {
        val f = fixture("home-first")
        for (c in f.rows("up")) {
            val out = c.getValue("out").takeIf { it !is JsonNull }?.time
            val made = c.getValue("made").time
            val got = comesUp(made, c["focus"]?.time, c["off"]?.time, c.on("meeting"), f.getValue("now").time)
            assertEquals(c.getValue("name").text, out, got)
        }
    }

    @Test fun laterSaysWhoNeedsItToday() {
        val now = HomeFixture.at("09:42")
        assertEquals("Until when? Ada needs it by noon", laterTitle("Ada", HomeFixture.at("12:00"), now))
        assertEquals("Until when?", laterTitle("Ada", HomeFixture.at("12:00", 23), now))
        assertEquals("Until when?", laterTitle("Ada", null, now))
    }

    @Test fun whatAnAskSays() {
        for (c in fixture("home-first").rows("asks")) {
            val (who, people) = c.getValue("who").text to c.getValue("people").text
            val title = c.getValue("title").text
            val said = askWords(who, people, title, c.getValue("text").text)
            assertEquals(title, c.list("out").map { it.text }, said.toList())
        }
    }

    @Test fun theMorningBrief() {
        val f = fixture("morning-brief")
        val now = f.getValue("now").time
        for (c in f.rows("cases")) {
            val chats = c.list("chats").associate { it.jsonArray[0].text to it.jsonArray[1].text }
            val lines = briefLines(c.list("rows").map { it.toString() }).orEmpty()
            val left = briefLeft(lines, c.list("open").map { it.text }.toSet(), chats)
            val got = left.map { listOf(it.key, it.title, it.why) }
            assertEquals(c.getValue("name").text, c.list("out").map { l -> l.jsonArray.map { it.text } }, got)
        }
        for (c in f.rows("quiet")) {
            val meetings = c.list("meetings").map { it.jsonArray[0].text to it.jsonArray[1].time }
            assertEquals(c.getValue("out").text, nothingWaits(meetings, now))
        }
        for (c in f.rows("read")) {
            assertEquals(c.getValue("out").text, lastRead(c.getValue("profile").text, c.getValue("at").time, now))
        }
        for (c in f.rows("together")) {
            val said = together(c.list("titles").map { it.text }, c.on("question"), c.list("at").map { it.time }, now)
            assertEquals(c.list("out").map { it.text }, said.toList())
        }
    }

    @Test fun theRowsOfToday() {
        val f = fixture("home-day")
        val now = f.getValue("now").time
        for (c in f.rows("cases")) {
            val tasks = c.list("tasks").map { it.jsonArray }.filter { it[1] !is JsonNull }
                .map { it[0].text to it[1].time }
            val meetings = c.list("meetings").map { it.jsonArray }.map { Triple(it[0].text, it[1].time, it[2].time) }
            val day = homeDay(tasks, meetings, now)
            assertEquals(c.list("rows").map { it.text }, day.rows(c["first"]?.text).map { it.key })
            val got = listOf(day.late, day.before, day.after, day.any).map { part -> part.map { it.key } }
            val all = c.getValue("all").jsonObject
            assertEquals(
                c.getValue("name").text,
                listOf("late", "before", "after", "any").map { k -> all.list(k).map { it.text } },
                got
            )
            assertEquals(c.getValue("untimed").jsonPrimitive.contentOrNull, day.untimed)
        }
        for (l in f.list("late")) assertEquals(l.jsonArray[1].text, lateFor(l.jsonArray[0].time, now))
    }
}
