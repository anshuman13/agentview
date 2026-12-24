package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// The cases of shared/fixtures/board-*.json, which shared/board/board.test.ts runs too.
class BoardCasesTest {
    private fun fixture(file: String): JsonObject {
        val text = File("../../shared/fixtures/$file.json").readText()
        return Json.parseToJsonElement(text).jsonObject
    }

    private fun JsonObject.list(k: String) = getValue(k).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
    private fun JsonObject.opt(k: String): JsonElement? = this[k]?.takeIf { it !is JsonNull }
    private fun JsonObject.optStr(k: String) = opt(k)?.jsonPrimitive?.contentOrNull
    private fun JsonObject.optLong(k: String) = opt(k)?.jsonPrimitive?.long
    private fun JsonObject.int(k: String) = getValue(k).jsonPrimitive.int
    private fun JsonObject.strings(k: String) = getValue(k).jsonArray.map { it.jsonPrimitive.content }
    private fun JsonObject.chip() = Chip(str("text"), str("over") == "true")

    private fun card(o: JsonObject) = BoardCard(
        id = o.optStr("id").orEmpty(),
        board = o.optStr("board"),
        order = o.opt("board_order")?.jsonPrimitive?.double,
        project = o.optStr("group_name"),
        made = o.optLong("made") ?: 0,
    )

    @Test fun parse() {
        for (c in fixture("board-tokens").list("parse")) {
            val v = c.getValue("value")
            val want = when {
                v is JsonNull -> Parsed.Value(null)
                v.jsonPrimitive.contentOrNull == "invalid" -> Parsed.Invalid
                else -> Parsed.Value(v.jsonPrimitive.long)
            }
            assertEquals(c.str("text"), want, parseTokens(c.str("text")))
        }
    }

    @Test fun format() {
        val f = fixture("board-tokens")
        for (c in f.list("format")) assertEquals(c.str("text"), formatTokens(c.getValue("n").jsonPrimitive.long))
        for (c in f.list("chip")) {
            val want = c.opt("chip")?.jsonObject?.chip()
            assertEquals(c.str("name"), want, tokenChip(c.optLong("used"), c.optLong("est")))
        }
    }

    @Test fun sort() {
        for (c in fixture("board-moves").list("sort")) {
            assertEquals(c.str("name"), c.strings("expected"), sortCards(c.list("cards").map(::card)).map { it.id })
        }
    }

    @Test fun drop() {
        for (c in fixture("board-moves").list("drop")) {
            val got = dropOrder(c.list("others").map(::card), c.int("index"))
            assertEquals(c.str("name"), c.getValue("expected").jsonPrimitive.double, got, 0.0)
        }
    }

    @Test fun columns() {
        for (c in fixture("board-view").list("columns")) {
            assertEquals(c.str("name"), c.optStr("column"), Column.of(c.optStr("board"))?.key)
        }
    }

    @Test fun read() {
        for (c in fixture("board-view").list("read")) {
            val v = readView(c.optStr("text"))
            assertEquals(c.str("name"), c.getValue("expected").jsonObject.optStr("project"), v.project)
            assertEquals("${c.str("name")} round trip", v, readView(viewJson(v)))
        }
    }

    @Test fun projectsAndHues() {
        val f = fixture("board-view")
        for (c in f.list("projects")) {
            assertEquals(c.str("name"), c.strings("expected"), projects(c.list("cards").map(::card)))
        }
        for (c in f.list("hues")) assertEquals(c.str("name"), c.str("hue"), projectHue(c.str("project")).key)
    }

    @Test fun cards() {
        for (c in fixture("board-view").list("cards")) {
            val got = viewCards(c.list("cards").map(::card), BoardView(c.optStr("project")))
            val columns = c.getValue("columns").jsonObject
            val want = columns.keys.associateWith { columns.strings(it) }
            assertEquals(c.str("name"), want, got.entries.associate { it.key.key to it.value.map { x -> x.id } })
        }
    }

    private fun part(o: JsonObject): TextPart = when (o.str("kind")) {
        "sketch" -> TextPart.Sketch(o.str("text"), o.str("name"), o.str("slug"), o.str("screen"))
        "image" -> TextPart.Image(o.str("text"), o.str("name"), o.str("path"))
        else -> TextPart.Plain(o.str("text"))
    }

    @Test fun sketches() {
        val f = fixture("board-sketch")
        val screens = f.list("screens").map { DrawnScreen(it.str("slug"), it.str("screen"), it.str("name")) }
        for (c in f.list("read")) {
            val parts = readParts(c.str("text"), screens)
            assertEquals(c.str("name"), c.list("parts").map(::part), parts)
            assertEquals(c.str("name"), c.str("text"), writeParts(parts))
        }
        for (c in f.list("sketchLines")) {
            assertEquals(c.str("line"), sketchLine(c.str("name"), c.str("slug"), c.str("screen")))
        }
        for (c in f.list("imageLines")) assertEquals(c.str("line"), imageLine(c.str("name"), c.str("path")))
    }
}
