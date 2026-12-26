package no.pradhan.agentview.nativeapp.codex.tasks

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

// shared/fixtures/task-moves.json and task-from.json, which the desktop app runs too.
class TaskMovedTest {
    private val before = codexZone

    @Before fun zone() { codexZone = ZoneId.of("Europe/Oslo") }

    @After fun restore() { codexZone = before }

    private fun fixture(name: String) =
        Json.parseToJsonElement(File("../../shared/fixtures/$name.json").readText()).jsonObject

    private fun JsonObject.list(key: String) = getValue(key).jsonArray.map { it.jsonObject }

    private val JsonElement?.text get() = this?.jsonPrimitive?.contentOrNull

    private fun time(e: JsonElement?) =
        e.text?.let { LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli() }

    private fun stamp(e: JsonElement?) = time(e)?.let(::JsonPrimitive) ?: JsonNull

    private fun row(o: JsonObject): Row {
        val moves = o["moves"]?.jsonArray?.map { m ->
            JsonObject(m.jsonObject + listOf("at", "from", "to").associateWith { stamp(m.jsonObject[it]) })
        }
        val made = time(o["made"])?.let { mapOf("source" to it) }.orEmpty()
        val f = o + listOf("at", "rolled_from").associateWith { stamp(o[it]) } +
            ("moves" to (moves?.let { JsonPrimitive(JsonArray(it).toString()) } ?: JsonNull))
        return Row("items", "t", "work", 1, times = made, f = f + ("status" to JsonPrimitive("open")))
    }

    @Test fun theFirstDueDayStaysThroughSeveralMoves() {
        val fx = fixture("task-moves")
        val now = time(fx["now"])!!
        for (c in fx.list("cases")) {
            val name = c["name"].text
            val r = row(c.getValue("row").jsonObject)
            assertEquals(name, c["first"].text, firstDue(r)?.let { longDate(it, now) })
            val page = c["page"] as? JsonObject
            val got = trailOf(r, c["title"].text!!, now)
            assertEquals(name, page?.get("heading").text, got?.heading)
            assertEquals(name, page?.get("says").text, got?.says)
            val rows = page?.get("rows")?.jsonArray?.map { e -> e.jsonArray.map { it.text } }
            assertEquals(name, rows, got?.rows?.map { it.toList() })
        }
        for (c in fx.list("when")) {
            val at = time(c["at"])
            assertEquals(c["when"].text, whenWords(at, now))
            assertEquals(c["said"].text, movedWords(at, now))
        }
    }

    @Test fun whereATaskCameFrom() {
        val fx = fixture("task-from")
        val now = time(fx["now"])!!
        for (c in fx.list("cases")) {
            val r = row(c.getValue("row").jsonObject)
            assertEquals(c["name"].text, c["from"].text, fromLabel(r, "Shop sync".takeIf { r.meetingId == "m1" }))
            assertEquals(c["name"].text, c["asked"].text, askedLine(r, now))
        }
    }
}
