package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class CodeColorsTest {
    private fun fixture(
        name: String
    ) = Json.parseToJsonElement(File("../../shared/fixtures/$name").readText()).jsonArray

    private val kinds = mapOf(
        "keyword" to Syn.Keyword, "string" to Syn.Str, "number" to Syn.Num, "comment" to Syn.Comment,
        "type" to Syn.Type, "property" to Syn.Property, "definition" to Syn.Definition, "operator" to Syn.Operator,
        "invalid" to Syn.Invalid,
    )

    @Test fun languageIdsMatchTheSharedFixture() {
        fixture("code-langs.json").forEach { c ->
            val (input, id) = c.jsonArray.let {
                it[0].jsonPrimitive.content to it[1].let { v -> if (v is JsonNull) null else v.jsonPrimitive.content }
            }
            assertEquals(input, id, codeLang(input))
        }
    }

    @Test fun colorsMatchTheSharedFixture() {
        val cases = fixture("code-colors.json")
        assertTrue(cases.size >= 30)
        cases.forEach { c ->
            val o = c.jsonObject
            val lang = o["lang"]!!.jsonPrimitive.content
            val code = o["code"]!!.jsonPrimitive.content
            val lines = code.split('\n')
            val spans = highlight(code, langOfId(lang))
            // The kind of every character of code, or null where it is plain.
            val perChar = lines.flatMapIndexed { i, line ->
                val row = arrayOfNulls<Syn>(line.length)
                for (s in spans[i]) for (k in s.start until minOf(s.end, line.length)) row[k] = s.syn
                (if (i > 0) listOf<Syn?>(null) else emptyList()) + row.toList()
            }
            o["expect"]!!.jsonArray.forEach { e ->
                val (text, kind) = e.jsonArray.map { it.jsonPrimitive.content }
                val at = code.indexOf(text)
                assertTrue("$lang $text", at >= 0)
                assertEquals("$lang $text", setOf(kinds.getValue(kind)), perChar.subList(at, at + text.length).toSet())
            }
        }
    }

    @Test fun diffLinesMatchTheSharedFixture() {
        fixture("diff-lines.json").forEach { c ->
            val o = c.jsonObject
            val text = o["text"]!!.jsonPrimitive.content
            assertEquals(text, o["diff"]!!.jsonPrimitive.content.toBoolean(), isUnifiedDiff(text))
            assertEquals(text, o["kinds"]!!.jsonArray.map { it.jsonPrimitive.content }, diffKinds(text))
        }
    }

    @Test fun veryLongTextStaysPlain() {
        val big = "{\"a\": \"${"x".repeat(150_000)}\"}"
        assertTrue(highlight(big, Lang.Json).all { it.isEmpty() })
    }
}
