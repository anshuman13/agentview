package no.pradhan.agentview.nativeapp.chat.later

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.codexZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.time.LocalDateTime

private fun at(t: String) = LocalDateTime.parse(t).atZone(codexZone).toInstant().toEpochMilli()
private fun at(e: JsonElement?) = e?.jsonPrimitive?.contentOrNull?.let(::at)

// shared/fixtures/later.json, which the desktop suite also runs.
class LaterTimeTest {
    private val cases = Json.parseToJsonElement(File("../../shared/fixtures/later.json").readText()).jsonObject

    @Test fun noTimeIsOfferedThatIsNoUse() {
        for (c in cases.getValue("times").jsonArray.map { it.jsonObject }) {
            val want = c.getValue("times").jsonArray.map { it.jsonArray }
                .map { (label, time) -> label.jsonPrimitive.content to at(time) }
            val got = laterTimes(at(c["now"])!!, at(c["deadline"])).map { it.label to it.at }
            assertEquals(c["name"].toString(), want, got)
        }
    }

    @Test fun itSaysWhenItAsksAgain() {
        for (c in cases.getValue("words").jsonArray.map { it.jsonObject }) {
            val (now, until) = at(c["now"])!! to at(c["until"])!!
            assertEquals(c.getValue("row").jsonPrimitive.content, laterRow(until, now))
            assertEquals(c.getValue("line").jsonPrimitive.content, asksAgain(until, now))
        }
    }

    @Test fun aPickedTimeIsAheadAndBeforeTheDeadline() {
        val now = at("2026-12-22T09:41:00")
        val stops = at("2026-12-22T14:00:00")
        assertNull(notThen(stops, now, stops))
        assertEquals("The build stops before then", notThen(stops + 1, now, stops))
        assertEquals("This time has passed", notThen(now, now, null))
    }
}
