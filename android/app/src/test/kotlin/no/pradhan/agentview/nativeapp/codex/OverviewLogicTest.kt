package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.TodayTaskText
import no.pradhan.agentview.nativeapp.codex.overview.todayTaskText
import no.pradhan.agentview.nativeapp.codex.tasks.taskDay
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

    // A blank Today task is Untitled and an overdue row's meta is its due text.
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
            TodayTaskText("Untitled", "3d late", null),
            todayTaskText(task("", now - 3 * 86_400_000L), true, TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            TodayTaskText("Send invoice", null, "Slack"),
            todayTaskText(task("Send invoice", null), false, TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals("Untitled", shownTitle(task(" ", null)))
        assertEquals("Send invoice", shownTitle(task("Send invoice", null)))
    }
}
