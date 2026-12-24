package no.pradhan.agentview.nativeapp.chat.buildpage.night

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// When the page asks you nothing, and what it offers for what was not built. The desktop app reads the same list, where
// {until} and {from} stand for those times on the clock here.
class NightLogicTest {
    // The title, the text, whether it can be left out, and the button that goes on with it.
    private data class Card(val title: String, val text: String, val out: Boolean, val again: String?)

    private val fixture = File("../../shared/fixtures/build-night.json")
    private val cases = Json.parseToJsonElement(fixture.readText()).jsonArray.map { it.jsonObject }

    private fun JsonObject.words(key: String) =
        (get(key) as? JsonArray).orEmpty().map { it.jsonPrimitive.content }

    private fun cardOf(json: JsonElement, told: (String) -> String): Card? = (json as? JsonArray)?.let {
        val own = it.map(JsonElement::jsonPrimitive)
        Card(own[0].content, told(own[1].content), own[2].boolean, own[3].contentOrNull)
    }

    private fun cardOf(it: Missing) = Card(it.title, it.text, it.out, it.again)

    @Test fun whatANightSaysAndWhatWasNotBuilt() {
        for (case in cases) {
            val name = case.getValue("name").jsonPrimitive.content
            val now = case.getValue("now").jsonPrimitive.long
            val b = protocolJson.decodeFromJsonElement<EngineBuild>(case.getValue("build"))
            val from = b.parts.firstNotNullOfOrNull { it.notBuilt?.from }?.toLong() ?: 0
            val told = { text: String ->
                text.replace("{until}", clock(b.until ?: 0)).replace("{from}", clock(from))
            }
            val cards = { key: String -> case.getValue(key).jsonArray.map { cardOf(it, told) } }
            val line = case.getValue("line").takeIf { it !is JsonNull }?.jsonPrimitive?.content
            assertEquals(name, case.getValue("night").jsonPrimitive.boolean, isNight(b, now))
            assertEquals(name, line?.let(told), nightLine(b, now))
            assertEquals(name, cards("features"), b.parts.map { missingFeature(b, it, now)?.let(::cardOf) })
            assertEquals(name, cards("tasks"), b.tasks.map { missingTask(b, it, now)?.let(::cardOf) })
            val leads = missingNow(b, case.words("asked").toSet(), now).map { it.feature }
            assertEquals(name, case.words("leads"), leads)
            assertEquals(name, case.words("did"), b.parts.filter { it.found != null }.map(::didWith))
        }
    }
}
