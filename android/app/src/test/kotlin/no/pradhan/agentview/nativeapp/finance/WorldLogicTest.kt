package no.pradhan.agentview.nativeapp.finance

import java.io.File
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test

class WorldLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/world.json").readText()).jsonObject
    private fun cases(key: String) = fx[key]!!.jsonArray.map { it.jsonObject }
    private fun <T> dec(s: KSerializer<T>, e: JsonElement?): T = protocolJson.decodeFromJsonElement(s, e ?: JsonNull)
    private val bars = ListSerializer(Bar.serializer())

    @Test fun changesMatchTheSharedCases() = cases("changes").forEach { c ->
        val got = changes(dec(bars, c["bars"]), dec(ChangeQuote.serializer().nullable, c["quote"]), c["today"]!!.jsonPrimitive.content)
        assertEquals(c["name"]!!.jsonPrimitive.content, dec(Changes.serializer(), c["expected"]), got)
    }

    @Test fun weeklyPointsMatchTheSharedCases() = cases("weeklyPoints").forEach { c ->
        assertEquals(c["name"]!!.jsonPrimitive.content, dec(bars, c["expected"]), weeklyPoints(dec(bars, c["bars"])))
    }
}
