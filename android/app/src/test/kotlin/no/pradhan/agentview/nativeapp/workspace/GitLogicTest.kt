package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class GitLogicTest {
    @Test fun alsoCommitsFixture() {
        for (case in Json.parseToJsonElement(File("../../shared/fixtures/also-commits.json").readText()).jsonArray) {
            val c = case.jsonObject
            val staged = c.getValue("staged").jsonArray.map { it.jsonPrimitive.content }
            val line = c.getValue("line").jsonPrimitive.contentOrNull
            val name = c.getValue("name").jsonPrimitive.content
            assertEquals(name, line, alsoCommits(staged, c.getValue("stopped").jsonPrimitive.boolean))
        }
    }

    @Test fun conflictMarksFixture() {
        for (case in Json.parseToJsonElement(File("../../shared/fixtures/conflict-marks.json").readText()).jsonArray) {
            val c = case.jsonObject
            val text = c.getValue("text").jsonPrimitive.content
            val marks = marksIn(text)
            assertEquals(text, c.getValue("file").jsonPrimitive.contentOrNull, marks?.file)
            assertEquals(text, c.getValue("line").jsonPrimitive.intOrNull, marks?.line)
        }
    }

    @Test fun undoTextFixture() {
        val list = Json.parseToJsonElement(File("../../shared/fixtures/undo-text.json").readText()).jsonObject
        val files = { c: JsonObject -> c.getValue("files").jsonArray.map { it.jsonPrimitive.content } }
        val pair = { c: JsonObject, a: String, b: String ->
            c.getValue(a).jsonPrimitive.content to c.getValue(b).jsonPrimitive.content
        }
        for (c in list.getValue("line").jsonArray.map { it.jsonObject }) {
            assertEquals(pair(c, "text", "action"), undoneLine(files(c), c.getValue("back").jsonPrimitive.boolean))
        }
        for (c in list.getValue("all").jsonArray.map { it.jsonObject }) {
            val asked = undoAllAsk(c.getValue("files").jsonPrimitive.int, c.getValue("new").jsonPrimitive.boolean)
            assertEquals(pair(c, "title", "detail"), asked)
        }
        for (c in list.getValue("changed").jsonArray.map { it.jsonObject }) {
            assertEquals(pair(c, "title", "detail"), changedAsk(files(c)))
        }
    }

    @Test fun diffPathPassesBaseAndWsOnlyWhenSet() {
        assertEquals("/api/git/branch", diffPath("branch", mapOf("base" to null), false))
        assertEquals("/api/git/branch?base=feat%2Fx%20y&ws=0", diffPath("branch", mapOf("base" to "feat/x y"), true))
        assertEquals("/api/git/show?hash=abc123", diffPath("show", mapOf("hash" to "abc123"), false))
    }
}
