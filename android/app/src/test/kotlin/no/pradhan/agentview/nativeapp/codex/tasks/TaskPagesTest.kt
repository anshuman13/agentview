package no.pradhan.agentview.nativeapp.codex.tasks

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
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

// shared/fixtures/tasks-page.json, which the desktop app runs too.
class TaskPagesTest {
    private val before = codexZone
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/tasks-page.json").readText()).jsonObject
    private val now by lazy { time(fx.getValue("now"))!! }

    @Before fun zone() { codexZone = ZoneId.of("Europe/Oslo") }

    @After fun restore() { codexZone = before }

    private val JsonElement?.text get() = this?.jsonPrimitive?.contentOrNull

    private fun time(e: JsonElement?) =
        e.text?.let { LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli() }

    private fun row(o: JsonObject, id: String = o["id"].text!!): Row {
        val given = o.filterKeys { it !in setOf("made", "closed", "assigned", "at", "rolled_from") }
        val due = listOf("at", "rolled_from").associateWith { k -> time(o[k])?.let(::JsonPrimitive) ?: JsonNull }
        val base = mapOf("title" to id, "status" to "open", "source" to "capture").mapValues { JsonPrimitive(it.value) }
        val times = listOf("made" to "source", "closed" to "status", "assigned" to "assignee")
            .mapNotNull { (k, column) -> time(o[k])?.let { column to it } }
        return Row("items", id, o["profile"].text ?: "work", 1, times = times.toMap(), f = base + given + due)
    }

    private fun view(page: String) = when (page) {
        "first" -> TaskView.First
        "thisweek" -> TaskView.ThisWeek
        "later" -> TaskView.Later
        "open" -> TaskView.All(Show.Open)
        "people" -> TaskView.All(Show.People)
        "waiting" -> TaskView.All(Show.Waiting)
        "nodate" -> TaskView.All(Show.NoDate)
        "finished" -> TaskView.All(Show.Finished)
        "personal" -> TaskView.All(Show.Personal)
        else -> TaskView.Day(time(JsonPrimitive(page))!!)
    }

    private fun page(c: JsonObject): TaskPageOf {
        val rows = fx.getValue("sets").jsonObject.getValue(c["set"].text!!).jsonArray.map { row(it.jsonObject) }
        val cap = c["cap"]?.jsonPrimitive?.int
        if (cap != null) {
            val open = rows.filter { it.status == "open" && it.source != "calendar" }
            return TaskPageOf(parts = weekParts(open, cap, now))
        }
        return taskPage(rows, null, view(c["page"].text!!), now, c["more"]?.jsonPrimitive?.int ?: 0)
    }

    private fun said(part: TaskPart) = Triple(
        part.label,
        part.rows.map { r -> listOfNotNull(r.id, taskEnd(r, part.end, now)).joinToString(" ") },
        part.leads?.label
    )

    @Test fun whatEachPageShows() {
        for (c in fx.getValue("pages").jsonArray.map { it.jsonObject }) {
            val name = c["name"].text
            val out = c.getValue("out").jsonObject
            val got = page(c)
            val parts = out.getValue("parts").jsonArray.map { it.jsonObject }.map { p ->
                Triple(p["label"].text, p.getValue("rows").jsonArray.map { it.text }, p["leads"].text)
            }
            assertEquals(name, parts, got.parts.map(::said))
            assertEquals(name, out["note"].text, got.note)
            assertEquals(name, out.getValue("folds").jsonArray.map { it.text }, got.folds.map { it.label })
        }
    }

    @Test fun whatTheLineOfATaskSays() {
        val titles = { key: String -> "Shop sync".takeIf { key == "work:m1" } }
        for (c in fx.getValue("lines").jsonArray.map { it.jsonObject }) {
            val end = if (c["waits"].text == "true") End.Waits else End.Day
            val line = taskLine(row(c.getValue("row").jsonObject, "t"), end, now, titles).ifEmpty { null }
            assertEquals(c["name"].text, c["line"].text, line)
        }
    }

    @Test fun theEstimateIsNotInTheTitleOfARow() {
        val said = JsonObject(mapOf("title" to JsonPrimitive("Plan the talk ~2h")))
        assertEquals("Plan the talk", taskTitle(row(said, "a")))
    }
}
