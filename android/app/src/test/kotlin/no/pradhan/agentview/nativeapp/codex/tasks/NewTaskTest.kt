package no.pradhan.agentview.nativeapp.codex.tasks

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.newCapture
import no.pradhan.agentview.nativeapp.net.KeyValue
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class NewTaskTest {
    private val before = codexZone

    @Before fun zone() { codexZone = ZoneId.of("Europe/Oslo") }

    @After fun restore() { codexZone = before }

    private val JsonElement?.text get() = (this as? JsonPrimitive)?.contentOrNull

    private fun time(e: JsonElement?) =
        e.text?.let { LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli() }

    // The desktop app runs the same sentences.
    @Test fun aSentenceGivesTheSameTaskEverywhere() {
        val fx = Json.parseToJsonElement(File("../../shared/fixtures/quick-add.json").readText()).jsonObject
        val now = time(fx["now"])!!
        for (c in fx.getValue("cases").jsonArray.map { it.jsonObject }) {
            val typed = c["text"].text!!
            val new = parseNewTask(typed, c["off"].text, now)
            val side = sideOf(typed, emptyList(), now)
            val row = newCapture(new.text, "open", side, now, new.at)
            val want = c.getValue("expected").jsonObject
            assertEquals(
                c["name"].text,
                listOf(want["title"].text, time(want["at"]), want["repeat"].text) +
                    want.getValue("tags").jsonArray.map { it.text } +
                    listOf("profile", "when", "added", "listed").map { want[it].text },
                listOf(new.title, new.at, new.repeat) + new.tags +
                    listOf(side, new.whenRead(now), new.added(now), listed(row, now))
            )
        }
    }

    @Test fun theWordsAreBackAfterTheAppWasClosedAndGoWithTheTask() {
        val kept = HashMap<String, String?>()
        val kv = object : KeyValue {
            override fun get(key: String) = kept[key]
            override fun put(key: String, value: String?) { kept[key] = value }
        }
        val typed = NewWords("Buy the pack at 10", "at 10", "personal")
        KeptWords(kv).put(typed)
        assertEquals(typed, KeptWords(kv).words)
        KeptWords(kv).put(typed.copy(text = ""))
        assertEquals(NewWords(), KeptWords(kv).words)
    }
}
