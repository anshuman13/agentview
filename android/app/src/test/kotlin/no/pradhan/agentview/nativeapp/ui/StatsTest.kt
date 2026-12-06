package no.pradhan.agentview.nativeapp.ui

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class StatsTest {
    private fun fixture(name: String) =
        Json.parseToJsonElement(File("../../shared/fixtures/$name").readText()).jsonObject

    @Test fun statChangeMatchesTheSharedFixture() {
        fixture("stat-change.json")["cases"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val value = o["value"]!!.jsonPrimitive.double
            val base = o["base"]!!.jsonPrimitive.doubleOrNull
            val got = statChange(value, base)
            val tone = o["tone"]!!.jsonPrimitive.content.replaceFirstChar { it.uppercase() }
            assertEquals("$value from $base", o["text"]!!.jsonPrimitive.content, got.text)
            assertEquals("$value from $base", tone, got.tone.name)
        }
    }

    @Test fun meterStateMatchesTheSharedFixture() {
        val fx = fixture("meter-state.json")
        assertEquals(fx["near"]!!.jsonPrimitive.double, METER_NEAR, 0.0)
        fx["cases"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val value = o["value"]!!.jsonPrimitive.double
            val limit = o["limit"]!!.jsonPrimitive.double
            val got = meterState(value, limit)
            val level = o["state"]!!.jsonPrimitive.content.replaceFirstChar { it.uppercase() }
            assertEquals("$value of $limit", level, got.level.name)
            assertEquals("$value of $limit", o["fraction"]!!.jsonPrimitive.double, got.fraction.toDouble(), 1e-6)
        }
    }
}
