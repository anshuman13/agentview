package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.MorningRow
import no.pradhan.agentview.nativeapp.codex.overview.liveMorning
import no.pradhan.agentview.nativeapp.codex.overview.parseMorningRows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class MorningLogicTest {
    @Test fun readsTheRowsAndSaysWhenItCannot() {
        val json = """[{"section":"closed","title":"Reply to Per","meta":"Answered","item":"t1","meeting":""},""" +
            """{"section":"plan","title":"Free 7h30"},{"section":"plan"}]"""
        assertEquals(
            listOf(MorningRow("closed", "Reply to Per", "Answered", "t1"), MorningRow("plan", "Free 7h30", "")),
            parseMorningRows(json)
        )
        assertEquals(emptyList<MorningRow>(), parseMorningRows("[]"))
        assertNull(parseMorningRows("nope"))
        assertNull(parseMorningRows(null))
    }

    // The desktop also makes the headline of each case; the phone's thread has the greeting instead.
    @Test fun liveMorningSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        fun time(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull?.let {
            LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli()
        }
        fun rows(c: JsonObject, table: String) = c.getValue(table).jsonArray.map { it.jsonObject }.associate { o ->
            val id = o.getValue("id").jsonPrimitive.content
            val f = mapOf(
                "status" to toJson(o["status"]?.jsonPrimitive?.contentOrNull),
                "starts_at" to toJson(time(o, "starts_at")),
                "ends_at" to toJson(time(o, "ends_at"))
            )
            id to Row(table, id, WORK, deleted = (o["deleted"]?.jsonPrimitive?.intOrNull ?: 0) != 0, f = f)
        }
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/morning-live.json").readText())
            .jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val brief = parseMorningRows(c.getValue("rows").toString()).orEmpty()
            val now = time(c, "now")!!
            val got = liveMorning(brief, rows(c, "items"), rows(c, "meetings"), time(c, "day") ?: now, now)
            val want = parseMorningRows(c.getValue("out").jsonObject.getValue("rows").toString())
            assertEquals(c.getValue("name").jsonPrimitive.content, want, got)
        }
    }
}
