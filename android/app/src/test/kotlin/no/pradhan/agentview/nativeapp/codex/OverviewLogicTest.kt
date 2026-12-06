package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.OVERDUE
import no.pradhan.agentview.nativeapp.codex.overview.PlainRow
import no.pradhan.agentview.nativeapp.codex.overview.TodayEntry
import no.pradhan.agentview.nativeapp.codex.overview.TodayTaskText
import no.pradhan.agentview.nativeapp.codex.overview.UpNextPick
import no.pradhan.agentview.nativeapp.codex.overview.todayRows
import no.pradhan.agentview.nativeapp.codex.overview.todayTaskText
import no.pradhan.agentview.nativeapp.codex.tasks.BoardColumn
import no.pradhan.agentview.nativeapp.codex.tasks.WeekBoard
import no.pradhan.agentview.nativeapp.codex.tasks.WeekCell
import no.pradhan.agentview.nativeapp.codex.tasks.taskDay
import no.pradhan.agentview.nativeapp.codex.tasks.weekBoard
import no.pradhan.agentview.nativeapp.codex.tasks.weekStrip
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class OverviewLogicTest {
    private fun time(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull?.let {
        LocalDateTime.parse(
            it
        ).atZone(codexZone).toInstant().toEpochMilli()
    }
    private fun rows(c: JsonObject, k: String) = c.getValue(
        k
    ).jsonArray.map { it.jsonObject }.map {
        PlainRow(
            it.getValue("key").jsonPrimitive.content,
            time(it, "at"),
            time(it, "ends_at"),
            it["status"]?.jsonPrimitive?.contentOrNull,
            it["rank"]?.jsonPrimitive?.content?.toLong()
        )
    }

    @Test fun taskDaySharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/task-days.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val out = c.getValue("out").jsonPrimitive.content
            val want = if (out[0].isDigit()) time(c, "out").toString() else out
            assertEquals(c.getValue("name").jsonPrimitive.content, want, taskDay(time(c, "at"), time(c, "now")!!))
        }
    }

    @Test fun weekStripSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/week-strip.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val want = c.getValue(
                "out"
            ).jsonArray.map { it.jsonObject }.map {
                WeekCell(
                    time(it, "day")!!,
                    it.getValue("tasks").jsonPrimitive.content.toInt(),
                    it.getValue("meetings").jsonPrimitive.content.toInt()
                )
            }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                weekStrip(rows(c, "tasks"), rows(c, "meetings"), time(c, "now")!!)
            )
        }
    }

    @Test fun weekBoardSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/week-board.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val out = c.getValue("out").jsonObject
            val keys = { o: JsonObject, k: String -> o.getValue(k).jsonArray.map { it.jsonPrimitive.content } }
            val rest = out.getValue("rest").jsonObject
            val want = WeekBoard(
                out.getValue(
                    "columns"
                ).jsonArray.map { it.jsonObject }.map {
                    BoardColumn(
                        time(it, "day")!!,
                        keys(it, "tasks"),
                        keys(it, "meetings")
                    )
                },
                rest.getValue("later").jsonPrimitive.content.toInt(),
                rest.getValue("nodate").jsonPrimitive.content.toInt()
            )
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                weekBoard(rows(c, "tasks"), rows(c, "meetings"), time(c, "now")!!)
            )
        }
    }

    @Test fun todayRowsSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/today-rows.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val p = c.getValue("pick").jsonObject
            val pick = UpNextPick(
                p["meeting"]?.jsonPrimitive?.contentOrNull,
                p["task"]?.jsonPrimitive?.contentOrNull,
                p["lead"]?.jsonPrimitive?.contentOrNull
            )
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { o ->
                TodayEntry(
                    o.getValue("kind").jsonPrimitive.content,
                    o["key"]?.jsonPrimitive?.contentOrNull,
                    o["keys"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty(),
                    o["count"]?.jsonPrimitive?.content?.toInt() ?: 0
                )
            }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                todayRows(
                    rows(c, "overdue"),
                    rows(c, "meetings"),
                    rows(c, "tasks"),
                    pick,
                    time(c, "now")!!,
                    c["unassigned"]?.jsonPrimitive?.content?.toInt() ?: 0,
                    c["brief"]?.jsonPrimitive?.content?.toBoolean() ?: false
                )
            )
        }
    }

    @Test fun sentMessageSharedCases() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/sent-text.json").readText()).jsonObject
        fun s(o: kotlinx.serialization.json.JsonObject, k: String) = o.getValue(k).jsonPrimitive.contentOrNull
        for (c in f.getValue("sent").jsonArray.map { it.jsonObject }) {
            assertEquals(s(c, "status"), s(c, "out"), sentMessage(s(c, "status")!!))
        }
    }

    // web Overview.test.tsx: a blank Today task is Untitled, an overdue row's meta is its due text and its badge
    // Overdue.
    @Test fun todayTaskTextTitlesAndOverdueMeta() {
        codexZone = ZoneId.of("Europe/Oslo")
        val now = LocalDateTime.parse("2026-12-04T12:00").atZone(codexZone).toInstant().toEpochMilli()
        fun task(title: String, at: Long?) = Row(
            "items",
            "t",
            WORK,
            f = listOfNotNull(
                "title" to kotlinx.serialization.json.JsonPrimitive(title),
                "status" to kotlinx.serialization.json.JsonPrimitive("open"),
                at?.let { "at" to kotlinx.serialization.json.JsonPrimitive(it) }
            ).toMap()
        )
        assertEquals(
            TodayTaskText("Untitled", "3d late", null, OVERDUE),
            todayTaskText(task("", now - 3 * 86_400_000L), true, "At risk", TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            TodayTaskText("Send invoice", null, "Slack"),
            todayTaskText(task("Send invoice", null), false, null, TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            TodayTaskText("Send invoice", null, "At risk"),
            todayTaskText(task("Send invoice", now + 3_600_000L), false, "At risk", TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            null,
            todayTaskText(task("Send invoice", now - 86_400_000L), false, null, TaskMetaParts("", "", ""), now).badge
        )
        assertEquals("Untitled", shownTitle(task(" ", null)))
        assertEquals("Send invoice", shownTitle(task("Send invoice", null)))
    }
}
