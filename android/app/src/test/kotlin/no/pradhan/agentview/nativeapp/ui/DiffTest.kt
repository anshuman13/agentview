package no.pradhan.agentview.nativeapp.ui

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.workspace.fileDiff
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class DiffTest {
    private fun show(a: String, b: String) = lineDiff(a, b).joinToString("|") { "${it.mark}${it.text}" }

    @Test
    fun marksAddedAndRemovedLines() {
        assertEquals(" x|-b|+c| z", show("x\nb\nz", "x\nc\nz"))
        assertEquals("+a|+b", show("", "a\nb"))
        assertEquals("-a", show("a", ""))
    }

    @Test
    fun fallsBackToWholeReplacementWhenHuge() {
        val a = (1..600).joinToString("\n") { "a$it" }
        val b = (1..600).joinToString("\n") { "b$it" }
        val d = lineDiff(a, b)
        assertEquals(1200, d.size)
        assertEquals('-', d.first().mark)
        assertEquals('+', d.last().mark)
    }

    // A file of `lines` lines, "line 0" and on, against itself with the lines of `put` replaced, or removed for null.
    @Test
    fun aLongFileShowsOnlyItsChanges() {
        val file = File("../../shared/fixtures/long-diff.json")
        Json.parseToJsonElement(file.readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            val put = c["put"]!!.jsonObject
            val old = List(c["lines"]!!.jsonPrimitive.int) { "line $it" }
            val new = old.mapIndexedNotNull { i, l ->
                if ("$i" in put) put["$i"]!!.jsonPrimitive.contentOrNull else l
            }
            val changes = fileDiff(old.joinToString("\n"), new.joinToString("\n")).filter { it.mark != ' ' }
            val expected = c["expected"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c["name"].toString(), expected, changes.map { "${it.mark}${it.text}" })
        }
    }
}
