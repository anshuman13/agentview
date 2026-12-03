package no.pradhan.agentview.nativeapp.codex

import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class OverviewLogicTest {
    private fun time(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull?.let { LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli() }
    private fun rows(c: JsonObject, k: String) = c.getValue(k).jsonArray.map { it.jsonObject }.map { PlainRow(it.getValue("key").jsonPrimitive.content, time(it, "at"), time(it, "ends_at"), it["status"]?.jsonPrimitive?.contentOrNull) }

    @Test fun upNextSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/up-next.json").readText()).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val out = c.getValue("out").jsonObject
            val want = UpNextPick(out["meeting"]?.jsonPrimitive?.contentOrNull, out["task"]?.jsonPrimitive?.contentOrNull, out["lead"]?.jsonPrimitive?.contentOrNull)
            assertEquals(c.getValue("name").jsonPrimitive.content, want, upNext(rows(c, "meetings"), rows(c, "tasks"), time(c, "now")!!))
        }
    }
}
