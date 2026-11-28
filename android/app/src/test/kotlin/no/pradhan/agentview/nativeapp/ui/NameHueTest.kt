package no.pradhan.agentview.nativeapp.ui

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class NameHueTest {
    @Test fun indicesMatchTheSharedFixture() {
        val fx = Json.parseToJsonElement(File("../../shared/fixtures/name-hue.json").readText()).jsonObject
        assertEquals(fx["palette"]!!.jsonPrimitive.int, NAME_HUE_COUNT)
        fx["cases"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            assertEquals(name, o["index"]!!.jsonPrimitive.int, nameHueIndex(name))
        }
    }
}
