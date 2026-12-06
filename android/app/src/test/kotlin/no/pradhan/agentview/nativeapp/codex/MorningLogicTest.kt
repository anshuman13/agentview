package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.LiveItem
import no.pradhan.agentview.nativeapp.codex.overview.LiveMeeting
import no.pradhan.agentview.nativeapp.codex.overview.MorningLine
import no.pradhan.agentview.nativeapp.codex.overview.MorningRow
import no.pradhan.agentview.nativeapp.codex.overview.TaskRow
import no.pradhan.agentview.nativeapp.codex.overview.liveMorning
import no.pradhan.agentview.nativeapp.codex.overview.morningChoice
import no.pradhan.agentview.nativeapp.codex.overview.morningChoiceText
import no.pradhan.agentview.nativeapp.codex.overview.morningLines
import no.pradhan.agentview.nativeapp.codex.overview.morningOpen
import no.pradhan.agentview.nativeapp.codex.overview.parseMorningRows
import no.pradhan.agentview.nativeapp.codex.overview.taskRows
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class MorningLogicTest {
    @Test fun morningOpenSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/morning-open.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val now = LocalDateTime.parse(
                c.getValue("now").jsonPrimitive.content
            ).atZone(codexZone).toInstant().toEpochMilli()
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("open").jsonPrimitive.content.toBoolean(),
                morningOpen(now, c.getValue("choice").jsonPrimitive.booleanOrNull)
            )
        }
    }

    @Test fun foldChoiceHoldsForItsDayOnly() {
        assertEquals(false, morningChoice(morningChoiceText(100L, false), 100L))
        assertEquals(true, morningChoice(morningChoiceText(100L, true), 100L))
        assertEquals(null, morningChoice(morningChoiceText(100L, true), 200L))
        assertEquals(null, morningChoice(null, 100L))
    }

    @Test fun turnsBriefRowsIntoOneLinePerTopic() {
        val rows =
            parseMorningRows(
                """[{"section":"tasks","title":"Send invoice","meta":"overdue"},{"section":"meetings",""" +
                    """"title":"Standup","meta":"09:00-09:30"},{"section":"meetings","title":"Review",""" +
                    """"meta":"13:00-14:00"},{"section":"plan","title":"Free 7h30","meta":""},{"section":"plan",""" +
                    """"title":"1 task at risk","meta":""},{"section":"closed","title":"Reply to Per",""" +
                    """"meta":"Answered","item":"t1"},{"section":"closed","title":"Send deck","meta":"Sent",""" +
                    """"item":"t2"},{"section":"maybe","title":"Book room","meta":"Booked","item":"t3"}]"""
            )
        assertEquals(
            listOf(
                MorningLine("Meetings", "Standup (09:00-09:30) and 1 more"),
                MorningLine("Time", "Free 7h30, 1 task at risk"),
                MorningLine("Tasks", "Send invoice (overdue)")
            ),
            morningLines(rows),
        )
        assertEquals(
            listOf(TaskRow("Reply to Per", "Answered", "t1"), TaskRow("Send deck", "Sent", "t2")),
            taskRows(rows, "closed")
        )
        assertEquals(listOf(TaskRow("Book room", "Booked", "t3")), taskRows(rows, "maybe"))
        assertEquals(emptyList<MorningRow>(), parseMorningRows("nope"))
    }

    @Test fun liveMorningSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        fun time(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull?.let {
            LocalDateTime.parse(
                it
            ).atZone(codexZone).toInstant().toEpochMilli()
        }
        fun gone(o: JsonObject) = (o["deleted"]?.jsonPrimitive?.intOrNull ?: 0) != 0
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/morning-live.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val items = c.getValue(
                "items"
            ).jsonArray.map { it.jsonObject }.map {
                LiveItem(
                    it.getValue("id").jsonPrimitive.content,
                    it["status"]?.jsonPrimitive?.contentOrNull,
                    gone(it)
                )
            }
            val meetings = c.getValue(
                "meetings"
            ).jsonArray.map { it.jsonObject }.map {
                LiveMeeting(
                    it.getValue("id").jsonPrimitive.content,
                    time(it, "starts_at"),
                    time(it, "ends_at"),
                    gone(it)
                )
            }
            val out = c.getValue("out").jsonObject
            val got = liveMorning(parseMorningRows(c.getValue("rows").toString()), items, meetings, time(c, "now")!!)
            val name = c.getValue("name").jsonPrimitive.content
            assertEquals(name, out.getValue("headline").jsonPrimitive.content, got.headline)
            assertEquals(name, parseMorningRows(out.getValue("rows").toString()), got.rows)
        }
    }
}
