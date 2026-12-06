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
import java.time.LocalDate
import java.time.ZoneId

// The cases of shared/fixtures/board-*.json; web runs them in shared/board/board.test.ts.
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
        id = o.str("id"),
        board = o.optStr("board"),
        order = o.opt("board_order")?.jsonPrimitive?.double,
        priority = o.opt("priority")?.jsonPrimitive?.int,
        repo = o.optStr("repo"),
        made = o.optLong("made") ?: 0,
        entered = o.optLong("entered") ?: 0,
        updated = o.optLong("updated") ?: 0,
    )

    private fun order(k: String) = Order.entries.first { it.key == k }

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
            val got = sortCards(c.list("cards").map(::card), order(c.str("order"))).map { it.id }
            assertEquals(c.str("name"), c.strings("expected"), got)
        }
    }

    @Test fun drop() {
        for (c in fixture("board-moves").list("drop")) {
            val moving = card(c.getValue("moving").jsonObject)
            val others = c.list("others").map(::card)
            val got = dropOrder(others, c.int("index"), order(c.str("order")), moving, Column.of(c.str("to")))
            assertEquals(c.str("name"), c.getValue("expected").jsonPrimitive.double, got, 0.0)
        }
    }

    @Test fun read() {
        for (c in fixture("board-view").list("read")) {
            val e = c.getValue("expected").jsonObject
            val v = readView(c.optStr("text"))
            val name = c.str("name")
            assertEquals(name, e.str("layout"), v.layout.key)
            assertEquals(name, e.str("rows"), v.rows.key)
            assertEquals(name, e.str("order"), v.order.key)
            assertEquals(name, e.str("period"), v.period.key)
            assertEquals(name, e.strings("fields"), v.fields.map { it.key })
            assertEquals(name, e.strings("hidden"), v.hidden.map { it.key })
            val limits = e.getValue("limits").jsonObject.mapValues { it.value.jsonPrimitive.int }
            assertEquals(name, limits, v.limits.mapKeys { it.key.key })
            assertEquals(name, e.optStr("repo"), v.repo)
            assertEquals("$name round trip", v, readView(viewJson(v)))
        }
    }

    @Test fun cards() {
        for (c in fixture("board-view").list("cards")) {
            val cards = c.list("cards").map(::card)
            val r = viewCards(cards, order(c.str("order")), c.optStr("repo"), c.getValue("since").jsonPrimitive.long)
            val want = c.getValue(
                "columns"
            ).jsonObject.keys.associateWith { c.getValue("columns").jsonObject.strings(it) }
            assertEquals(c.str("name"), want, r.columns.entries.associate { it.key.key to it.value.map { x -> x.id } })
            assertEquals(c.str("name"), c.int("hidden"), r.hidden)
        }
    }

    @Test fun lanesAndLimits() {
        val f = fixture("board-view")
        for (c in f.list("lanes")) {
            val want = c.getValue("expected").jsonArray.map { it.jsonPrimitive.contentOrNull }
            assertEquals(c.str("name"), want, lanes(c.list("cards").map(::card)))
        }
        for (c in f.list("wip")) {
            val want = c.opt("expected")?.jsonObject?.chip()
            assertEquals(want, wip(c.int("count"), c.opt("limit")?.jsonPrimitive?.int))
        }
    }

    @Test fun periods() {
        val zone = ZoneId.of("Europe/Oslo")
        fun at(d: Int, h: Int) = LocalDate.of(2026, 12, d).atTime(h, 0).atZone(zone).toInstant().toEpochMilli()
        val now = at(10, 15)
        assertEquals(at(7, 0), periodStart(Period.Week, now, zone))
        assertEquals(at(1, 0), periodStart(Period.Month, now, zone))
        assertEquals(0L, periodStart(Period.All, now, zone))
        assertEquals(at(7, 0), periodStart(Period.Week, at(13, 9), zone))
    }
}
