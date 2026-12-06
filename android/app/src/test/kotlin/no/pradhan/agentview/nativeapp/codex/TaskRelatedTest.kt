package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.codex.tasks.relatedSlackTitle
import no.pradhan.agentview.nativeapp.codex.tasks.relatedTitle
import no.pradhan.agentview.nativeapp.codex.tasks.relatedToTask
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

fun fixtureRow(table: String, e: JsonElement): Row {
    val o = e.jsonObject
    return Row(
        table,
        o.getValue("id").jsonPrimitive.content,
        o["profile"]?.jsonPrimitive?.content ?: WORK,
        updatedAt = o["updated_at"]?.jsonPrimitive?.long ?: 0,
        deleted = o["deleted"]?.jsonPrimitive?.int == 1,
        f = o
    )
}

class TaskRelatedTest {
    @Test fun relatedTitleFallsBackToUntitled() {
        fun m(t: String?) = Row(
            "meetings",
            "m1",
            WORK,
            f = if (t == null) {
                buildJsonObject {
                }
            } else {
                buildJsonObject { put("title", t) }
            }
        )
        assertEquals("Untitled", relatedTitle(m(null)))
        assertEquals("Untitled", relatedTitle(m("")))
        assertEquals("Untitled", relatedTitle(m("  ")))
        assertEquals("Budget sync", relatedTitle(m("Budget sync")))
    }

    @Test fun relatedSlackTitleUsesShownTitle() {
        fun s(title: String?, text: String?) = Row(
            "items",
            "s1",
            WORK,
            f = buildJsonObject {
                title?.let { put("title", it) }
                text?.let { put("text", it) }
            }
        )
        assertEquals("First line", relatedSlackTitle(s(null, "\n First line \nsecond")))
        assertEquals("Slack", relatedSlackTitle(s(" ", "  ")))
        assertEquals("Slack", relatedSlackTitle(s(null, null)))
        assertEquals("Ping", relatedSlackTitle(s(" Ping ", "body")))
    }

    @Test fun sharedCases() {
        for (c in Json.parseToJsonElement(File("../../shared/fixtures/related-to-task.json").readText()).jsonArray.map {
            it.jsonObject
        }) {
            val items = c.getValue("items").jsonArray.map { fixtureRow("items", it) }
            val meetings = c.getValue("meetings").jsonArray.map { fixtureRow("meetings", it) }
            val got = relatedToTask(
                items,
                meetings,
                fixtureRow("items", c.getValue("task")),
                c.getValue("now").jsonPrimitive.long
            ).map {
                it.id
            }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("expected").jsonArray.map {
                    it.jsonPrimitive.content
                },
                got
            )
        }
    }
}
