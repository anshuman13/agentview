package no.pradhan.agentview.nativeapp.codex

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Test

class UnassignedLogicTest {
    private fun str(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull
    private fun long(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.longOrNull

    @Test fun unassignedGroupsSharedCases() {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/unassigned-groups.json").readText()).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val meetings = c.getValue("meetings").jsonArray.map { it.jsonObject }.map { UnassignedMeeting(str(it, "key")!!, str(it, "title"), long(it, "starts_at")) }
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }.map { UnassignedRow(str(it, "key")!!, str(it, "meeting"), str(it, "status")) }
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { o -> UnassignedGroup(str(o, "meeting"), str(o, "title"), long(o, "at"), o.getValue("keys").jsonArray.map { it.jsonPrimitive.content }, o.getValue("old").jsonPrimitive.boolean) }
            assertEquals(str(c, "name"), want, unassignedGroups(rows, meetings, long(c, "now")!!))
        }
    }

    @Test fun recentDropsSharedCases() {
        val d = Json.parseToJsonElement(File("../../shared/fixtures/unassigned-dropped.json").readText()).jsonObject
        for (c in d.getValue("recent").jsonArray.map { it.jsonObject }) {
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }.map { DroppedRow(str(it, "key")!!, str(it, "status"), str(it, "tags"), long(it, "since")) }
            assertEquals(str(c, "name"), c.getValue("out").jsonArray.map { it.jsonPrimitive.content }, recentDrops(rows, long(d, "now")!!))
        }
    }

    @Test fun titlelessUnassignedAndReviewRowsReadUntitled() {
        fun row(status: String, title: String?) = Row("items", "u", WORK, f = listOfNotNull("status" to kotlinx.serialization.json.JsonPrimitive(status), title?.let { "title" to kotlinx.serialization.json.JsonPrimitive(it) }).toMap())
        assertEquals("Untitled", shownTitle(row("unassigned", null)))
        assertEquals("Untitled", shownTitle(row("suggested", "")))
        assertEquals("Send deck", shownTitle(row("unassigned", "Send deck")))
    }
}
