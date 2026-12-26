package no.pradhan.agentview.nativeapp.codex.plan

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

// shared/fixtures/plan-day.json, which the desktop app runs too. What saving writes is in CodexStoreTest.
class PlanDayTest {
    private val before = codexZone
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/plan-day.json").readText()).jsonObject
    private val now by lazy { time(fx["now"])!! }

    @Before fun zone() { codexZone = ZoneId.of("Europe/Oslo") }

    @After fun restore() { codexZone = before }

    private val JsonElement?.text get() = this?.jsonPrimitive?.contentOrNull

    private fun JsonElement?.list() = (this ?: JsonNull).takeIf { it != JsonNull }?.jsonArray.orEmpty()

    private fun rows(key: String) = fx[key].list().map { it.jsonObject }

    private fun ms(t: LocalDateTime) = t.atZone(codexZone).toInstant().toEpochMilli()

    private fun time(e: JsonElement?) = e.text?.let { ms(LocalDateTime.parse(it)) }

    private fun JsonObject.n(key: String) = getValue(key).jsonPrimitive.int

    @Test fun eachTaskHasATimeIsAskedAboutOrIsTooLong() {
        for (c in rows("plans")) {
            val name = c["name"].text
            val at = time(c["at"]) ?: now
            val on = if (c["tomorrow"].text == "true") On.Tomorrow else On.Today
            val day = Instant.ofEpochMilli(on.day(at)).atZone(codexZone).toLocalDate()
            fun clockOf(e: JsonElement) = e.text?.let { ms(day.atTime(LocalTime.parse(it))) }
            val jobs = c["tasks"].list().map { it.jsonArray }.map { t ->
                Job(t[0].text!!, clockOf(t[1]), t[2].jsonPrimitive.intOrNull)
            }
            val busy = c["busy"].list().map { clockOf(it.jsonArray[0])!! to clockOf(it.jsonArray[1])!! }
            val keys = { k: String -> c[k].list().mapTo(HashSet()) { it.text!! } }
            val p = planOf(jobs, Said(keys("out"), keys("hours")), busy, on.day(at), at)
            val slots = c["slots"].list().map { it.jsonArray }.map { s ->
                Triple(s[0].text, s[1].text, s[2].jsonPrimitive.intOrNull)
            }
            assertEquals(name, slots, p.slots.map { Triple(it.key, clock(it.at), it.min) })
            assertEquals(name, c["asks"].text, p.asks)
            assertEquals(name, c["long"].list().map { it.text }, p.long.map { it.first })
            assertEquals(name, c.n("free"), p.free)
            assertEquals(name, c["full"].text, p.full)
        }
    }

    @Test fun aLongOneMovesToTheFirstDayWithRoom() {
        for (c in rows("fits")) {
            val busy = c["busy"].list().map { time(it.jsonArray[0])!! to time(it.jsonArray[1])!! }
            val got = fitOf(c.n("min"), c["work"].text == "true", now) { busy }
                ?.let { (at, gap) -> at to fitWords(at, gap, now) }
            val out = c["out"].list()
            val want = out.takeIf { it.isNotEmpty() }?.let { time(it[0]) to (it[1].text to it[2].text) }
            assertEquals(c["name"].text, want, got)
        }
    }

    @Test fun whatThePagesSay() {
        for (c in fx["lengths"].list().map { it.jsonArray }) {
            assertEquals(c[1].text, shortLength(c[0].jsonPrimitive.int))
        }
        for (c in rows("long")) {
            assertEquals(c["row"].text, longRow(c.n("min"), c.n("free")))
            assertEquals(c["today"].text, On.Today.longWords(c.n("min"), c.n("free")))
            assertEquals(c["tomorrow"].text, On.Tomorrow.longWords(c.n("min"), c.n("free")))
        }
        for (c in rows("words")) {
            assertEquals(c["put"].text, On.Today.put(c.n("n"), c.n("moved")))
            assertEquals(c["done"].text, On.Today.done(c.n("n"), c.n("moved")))
            assertEquals(c["done_tomorrow"].text, On.Today.done(0, c.n("n")))
            assertEquals(c["put_tomorrow"].text, On.Tomorrow.put(c.n("n"), 0))
            assertEquals(c["done_tomorrow"].text, On.Tomorrow.done(c.n("n"), 0))
        }
        for (c in fx["gone"].list().map { it.jsonArray }) {
            assertEquals(c[1].text, On.Today.put(0, c[0].jsonPrimitive.int))
        }
        for (c in fx["failed"].list().map { it.jsonArray }) {
            assertEquals(c[1].text, notSavedWords(c[0].list().map { it.text!! }))
        }
        for (c in rows("none")) assertEquals(c["out"].text, noTasksWords(c["meetings"].list().map { time(it)!! }, now))
        assertTrue(ASKED.map(::shortLength) == listOf("15 min", "30 min", "1 hour", "2 hours"))
    }
}
