package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.wiki.Change
import no.pradhan.agentview.nativeapp.net.ToldAt
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

private const val NOW = 1_000L

// Which memory the page asks about, on the cases the desktop runs too, and what its answers write.
class MemoryAskTest {
    private val before = codexZone

    @Before fun zone() { codexZone = ZoneId.of("Europe/Oslo") }

    @After fun restore() { codexZone = before }

    private fun file(name: String) =
        Json.parseToJsonElement(File("../../shared/fixtures/$name.json").readText()).jsonObject

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull

    private fun time(s: String) = LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()

    // The times of a case are read as local ones, also those in doubt.
    private fun value(k: String, v: JsonElement): JsonElement = when {
        v is JsonObject -> JsonPrimitive(times(v).toString())
        v is JsonArray && k == "sources" -> JsonPrimitive(v.toString())
        k in listOf("at", "used_at", "settled") && v !is JsonNull -> JsonPrimitive(time(v.jsonPrimitive.content))
        else -> v
    }

    private fun times(o: JsonObject): JsonObject = JsonObject(
        o.mapValues { (k, v) -> if (v is JsonObject) times(v) else value(k, v) }
    )

    private fun fact(o: JsonObject): Row {
        val f = SYNCED_FIELDS.getValue("facts").associateWith { k -> o[k]?.let { value(k, it) } ?: JsonNull }
        val made = listOfNotNull(
            o.str("made")?.let { "added_by" to time(it) },
            o.str("stated")?.let { "state" to time(it) }
        ).toMap()
        return Row("facts", o.str("id")!!, o.str("profile") ?: WORK, deleted = "deleted" in o, times = made, f = f)
    }

    private fun told(ask: MemoryAsk): Map<String, Any?> = when (ask) {
        MemoryAsk.First -> mapOf("kind" to "first")
        MemoryAsk.Nothing -> mapOf("kind" to "nothing")
        is MemoryAsk.Suggested -> mapOf("kind" to "suggested", "of" to listOf(ask.fact.id), "old" to ask.old?.id)
        is MemoryAsk.Disagree -> mapOf("kind" to "disagree", "of" to listOf(ask.new.id, ask.old.id))
        is MemoryAsk.Old -> mapOf("kind" to "old", "of" to listOf(ask.fact.id), "why" to ask.why)
    }

    private fun wanted(o: JsonObject): Map<String, Any?> = o.mapValues { (_, v) ->
        if (v is JsonArray) v.map { it.jsonPrimitive.content } else v.jsonPrimitive.contentOrNull
    }

    @Test fun theQuestionThatWaits() {
        val all = file("memory-ask")
        val now = time(all.str("now")!!)
        for (c in all.getValue("cases").jsonArray.map { it.jsonObject }) {
            val facts = c.getValue("facts").jsonArray.map { fact(it.jsonObject) }
            val got = memoryAsk(facts, c.str("first")?.let { "$WORK:$it" }, now)
            assertEquals(c.str("name"), wanted(c.getValue("want").jsonObject), told(got))
        }
        for (c in all.getValue("more").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("want"), moreWait(c.getValue("n").jsonPrimitive.int))
        }
    }

    @Test fun whereAMemoryCameFrom() {
        val all = file("memory-from")
        val now = time(all.str("now")!!)
        for (c in all.getValue("cases").jsonArray.map { it.jsonObject }) {
            val from = memoryFrom(fact(c.getValue("fact").jsonObject), now)
            assertEquals(c.str("name"), c.str("head") to c.str("words"), from.head to from.words)
        }
    }

    @Test fun whatAnAnswerHad() {
        val all = file("memory-told")
        val told = protocolJson.decodeFromJsonElement<List<ToldAt>>(all.getValue("told"))
        val facts = all.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
            Row("facts", o.str("id")!!, WORK, f = o)
        }
        for (c in all.getValue("cases").jsonArray.map { it.jsonObject }) {
            val got = remembered(told, facts, c.getValue("at").jsonPrimitive.long, c.str("said")!!)
            assertEquals(
                c.str("name"),
                c.getValue("want").jsonArray.map { it.jsonPrimitive.content },
                got.map { it.id }
            )
        }
    }

    @Test fun whoIsToldAMemory() {
        val all = file("memory-page")
        val now = time(all.str("now")!!)
        fun facts(o: JsonObject) = o.getValue("facts").jsonArray.map { fact(it.jsonObject) }
        for (c in all.getValue("told").jsonArray.map { it.jsonObject }) {
            val facts = facts(c)
            assertEquals(c.str("name"), c.str("want"), toldTo(facts.first(), facts))
        }
        for (c in all.getValue("retired").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("want"), retiredLine(fact(c.getValue("fact").jsonObject), now))
        }
        val sides = all.getValue("sides").jsonObject
        assertEquals(sides.getValue("want").jsonArray.map { it.jsonPrimitive.content }, twins(facts(sides)).toList())
    }

    private fun live(id: String, vararg f: Pair<String, String>) =
        Row("facts", id, WORK, f = (listOf("text" to id) + f).associate { (k, v) -> k to JsonPrimitive(v) })

    private fun patches(changes: List<Change>) = changes.map { it.row.id to it.patch }

    @Test fun theOneYouKeepTakesThePlaceAndThePinOfTheOther() {
        val (a, b) = live("a") to live("b", "pinned" to "7")
        assertEquals(
            listOf("b" to mapOf("superseded_by" to "a"), "a" to mapOf("pinned" to NOW)),
            patches(keepOne(a, b, NOW))
        )
        assertEquals(listOf("a" to mapOf("superseded_by" to "b")), patches(keepOne(b, a, NOW)))
    }

    @Test fun twoYouKeepAreNotAskedAboutAgain() {
        val new = live("a", "text" to "The shop opens at 10:00 on Saturdays", "at" to "2")
        val old = live("b", "text" to "The shop opens at 09:00 on Saturdays", "at" to "1")
        assertEquals(MemoryAsk.Disagree(new, old), memoryAsk(listOf(old, new), null, NOW))
        val doubt = keepBoth(new, old).patch.getValue("doubt") as String
        val kept = new.copy(f = new.f + ("doubt" to JsonPrimitive(doubt)))
        assertEquals(MemoryAsk.Nothing, memoryAsk(listOf(old, kept), null, NOW))
        // An answer about one of them later does not forget the other.
        assertEquals("""{"settled":$NOW,"beside":["b"]}""", stillTrue(kept, NOW).patch["doubt"])
    }

    @Test fun aNewOneTakesThePlaceOfBoth() {
        val all = written("Open at 10:00", WORK, listOf(live("a"), live("b", "pinned" to "7")), NOW)
        val new = all.last()
        assertEquals(listOf("a", "b"), all.dropLast(1).map { it.row.id })
        assertEquals(setOf(new.row.id), all.dropLast(1).map { it.patch["superseded_by"] }.toSet())
        assertEquals(mapOf("state" to "live", "replaces" to "a", "pinned" to NOW), new.patch)
    }

    @Test fun otherWordsForASuggestionAreSavedAsItIsApproved() {
        val f = live("a", "state" to "proposed")
        val saved = approvedAs(f, "Better", listOf(f), NOW).single()
        assertEquals("Better" to "live", saved.patch["text"] to saved.patch["state"])
        assertEquals("a" to "proposed", saved.undo["text"] to saved.undo["state"])
    }
}
