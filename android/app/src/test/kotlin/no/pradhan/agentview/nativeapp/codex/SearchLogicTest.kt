package no.pradhan.agentview.nativeapp.codex

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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
}
