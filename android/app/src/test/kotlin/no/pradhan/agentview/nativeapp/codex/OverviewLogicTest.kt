package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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
}
