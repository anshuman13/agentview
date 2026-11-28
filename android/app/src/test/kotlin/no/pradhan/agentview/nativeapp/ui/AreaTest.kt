package no.pradhan.agentview.nativeapp.ui

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class AreaTest {
    @Test fun areasMatchTheSharedFixture() {
        val fx = Json.parseToJsonElement(File("../../shared/fixtures/area.json").readText()).jsonObject
        fx["cases"]!!.jsonArray.forEach { c ->
            val o = c.jsonObject
            val key = o["key"]!!.jsonPrimitive.content
            val area = o["area"].let { if (it == null || it is JsonNull) null else it.jsonPrimitive.content }
            assertEquals(key, area, areaOf(key))
        }
    }
}
