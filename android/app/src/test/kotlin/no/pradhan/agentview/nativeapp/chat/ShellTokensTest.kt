package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.chat.transcript.ShellKind
import no.pradhan.agentview.nativeapp.chat.transcript.cmdPreviewSpans
import no.pradhan.agentview.nativeapp.chat.transcript.readRows
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.transcript.shellTokens
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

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

    @Test fun previewKeepsCommandColorsAfterNewlines() {
        val p = cmdPreviewSpans("ls -la\ngit status")
        assertEquals("$ ls -la \u23CE git status", p.joinToString("") { it.text })
        assertEquals(listOf("ls", "git"), p.filter { it.kind == ShellKind.COMMAND }.map { it.text })
        val long = cmdPreviewSpans("echo " + "a".repeat(400))
        assertEquals(ShellKind.TEXT to "\u2026", long.last().kind to long.last().text)
    }

    @Test fun readRowsSplitTheLineNumber() {
        assertEquals(
            listOf("     1\t" to "val x = 1", null to "tail", "2\u2192" to "y"),
            readRows("     1\tval x = 1\ntail\n2\u2192y")
        )
    }
}
