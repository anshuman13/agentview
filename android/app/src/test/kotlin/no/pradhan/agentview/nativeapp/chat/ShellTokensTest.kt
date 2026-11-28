package no.pradhan.agentview.nativeapp.chat

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class ShellTokensTest {
    @Test fun spansMatchTheSharedFixture() {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/shell-tokens.json").readText()).jsonArray
        cases.forEach { c ->
            val o = c.jsonObject
            val input = o["input"]!!.jsonPrimitive.content
            val want = o["spans"]!!.jsonArray.map { s ->
                val (kind, text) = s.jsonArray.map { it.jsonPrimitive.content }
                kind.uppercase() to text
            }
            val got = shellTokens(input)
            assertEquals(input, want, got.map { it.kind.name to it.text })
            assertEquals(input, got.joinToString("") { it.text })
        }
    }
}
