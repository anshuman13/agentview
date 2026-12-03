package no.pradhan.agentview.nativeapp.codex

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Test

class SearchLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/task-search.json").readText()).jsonObject

    private val rows = fx.getValue("rows").jsonArray.map { e ->
        val o = e.jsonObject
        Row("items", o.getValue("id").jsonPrimitive.content, WORK, updatedAt = o["updated_at"]?.jsonPrimitive?.longOrNull ?: 0, f = o.filterValues { it != JsonNull })
    }

    @Test fun searchTasksSharedCases() {
        for (c in fx.getValue("cases").jsonArray.map { it.jsonObject }) {
            val ids = c.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.getValue("name").jsonPrimitive.content, ids, searchTasks(rows, c.getValue("query").jsonPrimitive.content).map { it.id })
        }
    }

    @Test fun hitStateSharedCases() {
        val st = fx.getValue("states").jsonObject
        val now = st.getValue("now").jsonPrimitive.long
        for (c in st.getValue("cases").jsonArray.map { it.jsonObject }) {
            val o = c.getValue("row").jsonObject
            val row = Row("items", "x", WORK, updatedAt = o["updated_at"]?.jsonPrimitive?.longOrNull ?: 0, f = o.filterValues { it != JsonNull })
            assertEquals(c.getValue("name").jsonPrimitive.content, c["state"]?.jsonPrimitive?.contentOrNull, hitState(row, now, { it.toString() }, { it.toString() }))
        }
    }

    @Test fun hitMetaShowsProfileOnlyUnderAll() {
        val row = Row("items", "x", WORK, updatedAt = 900, f = mapOf("status" to kotlinx.serialization.json.JsonPrimitive("done")))
        val h = Hit(row, "t", "snip", state = "Done 1 Dec", done = true)
        assertEquals(listOf("Work", "Done 1 Dec", "snip"), hitParts(h, true))
        assertEquals(listOf("Done 1 Dec", "snip"), hitParts(h, false))
    }
}
