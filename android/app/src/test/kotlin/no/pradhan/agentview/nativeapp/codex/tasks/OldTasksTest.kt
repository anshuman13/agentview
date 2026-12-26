package no.pradhan.agentview.nativeapp.codex.tasks

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.isFinished
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

// shared/fixtures/old-tasks.json, which the desktop app runs too. What an answer writes is in CodexStoreTest.
class OldTasksTest {
    private val before = codexZone
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/old-tasks.json").readText()).jsonObject
    private val now by lazy { time(fx["now"])!! }

    @Before fun zone() { codexZone = ZoneId.of("Europe/Oslo") }

    @After fun restore() { codexZone = before }

    private val JsonElement?.text get() = this?.jsonPrimitive?.contentOrNull

    private fun JsonObject.list(key: String) = getValue(key).jsonArray.map { it.jsonObject }

    private fun ms(t: LocalDateTime) = t.atZone(codexZone).toInstant().toEpochMilli()

    private fun time(e: JsonElement?) = e.text?.let { ms(LocalDateTime.parse(it)) }

    private fun row(o: JsonObject): Row {
        val due = listOf("at", "rolled_from").associateWith { k -> time(o[k])?.let(::JsonPrimitive) ?: JsonNull }
        return Row("items", o["id"].text ?: "t", "work", 1, f = o + due)
    }

    // Each is due a day after the one before it.
    private fun slid(count: JsonElement?): List<Row> {
        val first = LocalDateTime.of(2026, 12, 18, 9, 0)
        return List(count!!.jsonPrimitive.int) { i ->
            val f = mapOf(
                "status" to JsonPrimitive("suggested"),
                "rolls" to JsonPrimitive(3),
                "at" to JsonPrimitive(ms(first.plusDays(i + 3L))),
                "rolled_from" to JsonPrimitive(ms(first.plusDays(i.toLong())))
            )
            Row("items", "t$i", "work", 1, f = f)
        }
    }

    @Test fun aTaskThatKeptSlidingIsAskedAbout() {
        for (c in fx.list("asks")) {
            val rows = c["tasks"]?.jsonArray?.map { row(it.jsonObject) } ?: slid(c["count"])
            val said = when (val ask = oldAsk(rows, null)) {
                null -> null
                is OldAsk.One -> listOf(ask.row.id, oldQuestion(ask.row, now))
                is OldAsk.Many -> listOf(manyTitle(ask), manyLine(ask, now))
            }
            assertEquals(c["name"].text, (c["asks"] as? List<*>)?.map { (it as JsonElement).text }, said)
        }
    }

    @Test fun thePageHasTheOldestAndThenAMonthAtATime() {
        val p = fx.getValue("page").jsonObject
        val rows = slid(p["count"])
        val first = taskPage(rows, null, TaskView.Old(), now).parts.single()
        assertEquals(p.getValue("rows").jsonArray.map { it.text }, first.rows.map { it.id })
        assertEquals(p["end"].text, taskEnd(first.rows[0], End.First, now))
        assertEquals(p["leads"].text, first.leads?.label)
        val month = taskPage(rows, null, first.leads!!.to, now)
        val months = listOf(month) + month.folds.map { taskPage(rows, null, it.to, now) }
        val want = p.getValue("months").jsonArray.map { it.jsonArray[0].text to it.jsonArray[1].jsonPrimitive.int }
        assertEquals(want, months.map { m -> m.parts.single().let { it.label to it.rows.size } })
    }

    @Test fun whatIsSaidAfterAnAnswer() {
        for (c in fx.list("answers")) {
            val answer = oldAnswer(c["answer"].text!!)
            assertEquals(c["one"].text, answerSaid(answer, 1, now))
            assertEquals(c["many"].text, answerSaid(answer, MANY, now))
            assertEquals(c["over"].text, allAnswered(answer, MANY, now))
        }
        for (c in fx.getValue("again").jsonArray.map { it.jsonArray }) {
            assertEquals(c[1].text, againWords(c[0].jsonPrimitive.int))
        }
        for (c in fx.list("finished")) {
            assertEquals(c["name"].text, c["is"]!!.jsonPrimitive.boolean, isFinished(row(c.getValue("row").jsonObject)))
        }
    }
}

private const val MANY = 40

fun oldAnswer(name: String) = when (name) {
    "drop" -> OldAnswer.Drop
    "today" -> OldAnswer.Today
    "tomorrow" -> OldAnswer.Another(Shift.Tomorrow)
    "week" -> OldAnswer.Another(Shift.NextWeek)
    else -> OldAnswer.Another(Shift.Month)
}
