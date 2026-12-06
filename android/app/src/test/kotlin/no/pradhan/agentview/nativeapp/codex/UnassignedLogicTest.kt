package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import no.pradhan.agentview.nativeapp.codex.tasks.DroppedRow
import no.pradhan.agentview.nativeapp.codex.tasks.UnassignedGroup
import no.pradhan.agentview.nativeapp.codex.tasks.UnassignedMeeting
import no.pradhan.agentview.nativeapp.codex.tasks.UnassignedRow
import no.pradhan.agentview.nativeapp.codex.tasks.droppedMeta
import no.pradhan.agentview.nativeapp.codex.tasks.isDropped
import no.pradhan.agentview.nativeapp.codex.tasks.recentDrops
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.unassignedGroups
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class UnassignedLogicTest {
    private fun str(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull
    private fun long(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.longOrNull

    @Test fun unassignedGroupsSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/unassigned-groups.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val meetings = c.getValue(
                "meetings"
            ).jsonArray.map { it.jsonObject }.map {
                UnassignedMeeting(
                    str(it, "key")!!,
                    str(it, "title"),
                    long(it, "starts_at")
                )
            }
            val rows = c.getValue(
                "rows"
            ).jsonArray.map { it.jsonObject }.map {
                UnassignedRow(
                    str(it, "key")!!,
                    str(it, "meeting"),
                    str(it, "status")
                )
            }
            val want = c.getValue(
                "out"
            ).jsonArray.map { it.jsonObject }.map { o ->
                UnassignedGroup(
                    str(o, "meeting"),
                    str(o, "title"),
                    long(o, "at"),
                    o.getValue("keys").jsonArray.map { it.jsonPrimitive.content },
                    o.getValue("old").jsonPrimitive.boolean
                )
            }
            assertEquals(str(c, "name"), want, unassignedGroups(rows, meetings, long(c, "now")!!))
        }
    }

    @Test fun recentDropsSharedCases() {
        val d = Json.parseToJsonElement(File("../../shared/fixtures/unassigned-dropped.json").readText()).jsonObject
        for (c in d.getValue("recent").jsonArray.map { it.jsonObject }) {
            val rows = c.getValue(
                "rows"
            ).jsonArray.map { it.jsonObject }.map {
                DroppedRow(
                    str(it, "key")!!,
                    str(it, "status"),
                    str(it, "tags"),
                    long(it, "since")
                )
            }
            assertEquals(
                str(c, "name"),
                c.getValue("out").jsonArray.map { it.jsonPrimitive.content },
                recentDrops(rows, long(d, "now")!!)
            )
        }
    }

    @Test fun titlelessUnassignedAndReviewRowsReadUntitled() {
        fun row(status: String, title: String?) = Row(
            "items",
            "u",
            WORK,
            f = listOfNotNull(
                "status" to kotlinx.serialization.json.JsonPrimitive(status),
                title?.let { "title" to kotlinx.serialization.json.JsonPrimitive(it) }
            ).toMap()
        )
        assertEquals("Untitled", shownTitle(row("unassigned", null)))
        assertEquals("Untitled", shownTitle(row("suggested", "")))
        assertEquals("Send deck", shownTitle(row("unassigned", "Send deck")))
    }

    @Test fun splitListsThisWeeksDropsNewestFirstWithTheirMeta() {
        val now = 20 * 86_400_000L
        fun row(id: String, status: String, tags: String?, t: Long) = Row(
            "items",
            id,
            WORK,
            updatedAt = t,
            f = listOfNotNull(
                "status" to kotlinx.serialization.json.JsonPrimitive(status),
                tags?.let { "tags" to kotlinx.serialization.json.JsonPrimitive(it) }
            ).toMap()
        )
        val rows = listOf(
            row("old", "dismissed", "auto-done was-unassigned aged-out", now - 8 * 86_400_000L),
            row("a", "dismissed", "auto-done was-unassigned aged-out", now - 2 * 86_400_000L),
            row("mine", "dismissed", null, now - 86_400_000L),
            row("b", "dismissed", "auto-done was-unassigned aged-out", now - 86_400_000L),
        )
        val s = split(rows, null, now)
        assertEquals(listOf("b", "a"), s.dropped.map { it.id })
        assertEquals(emptyList<Row>(), s.doneToday)
        assertEquals(true, isDropped(rows[1]))
        assertEquals(false, isDropped(rows[2]))
        assertEquals("Standup", droppedMeta("Standup", null, now, now))
        assertEquals("No meeting · ${dayHeading(now, now)}", droppedMeta(null, null, now, now))
    }
}
