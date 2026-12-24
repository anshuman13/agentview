package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.Drafts
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.parseMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SketchChangeTest {
    private val kept = mutableMapOf<String, String>()
    private val kv = object : KeyValue {
        override fun get(key: String) = kept[key]
        override fun put(key: String, value: String?) {
            if (value == null) kept.remove(key) else kept[key] = value
        }
    }
    private val order = SketchKey("refunds", "order")
    private val wider = DesignNote("filled", 0.0, 22.5, "Pay", "Wider")
    private val blue = DesignNote("filled", 60.0, 40.0, "Back", "Blue")
    private val failed = SketchDrawing("failed", 3, "Group them", listOf(wider), why = "The chat was stopped")

    private fun changes() = SketchChanges(Drafts(kv))

    // The cases of shared/fixtures/sketch-kept.json, which hub/board/tests.rs runs too.
    @Test fun theWordsOfAFailedVersionComeBack() {
        for (case in Json.parseToJsonElement(File("../../shared/fixtures/sketch-kept.json").readText()).jsonArray) {
            val c = case.jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertEquals(c["name"], c["expected"], keptText(c.getValue("failed"), c.getValue("typed")))
        }
    }

    @Test fun typedWordsStayWhenTheAppCloses() {
        changes().of("c1", order).type("Bigger")
        assertEquals("Bigger", changes().of("c1", order).text)
        assertEquals("", changes().of("c2", order).text)
    }

    @Test fun aNoteBelongsToItsVersion() {
        val change = changes().of("c1", order)
        change.pin(1, listOf(wider))
        change.pin(2, listOf(blue))
        change.pin(1, emptyList())
        assertTrue(change.notes(1).isEmpty())
        assertEquals(listOf(blue), change.notes(2))
    }

    @Test fun whatWasTypedAfterSendingStays() {
        val change = changes().of("c1", order)
        assertNull(change.ask(2))
        change.type("Bigger")
        change.pin(2, listOf(wider))
        val asked = change.ask(2)!!
        assertNull("one at a time", change.ask(2))
        change.type("And blue")
        change.pin(2, listOf(wider, blue))
        change.took(asked)
        assertEquals("And blue", change.text)
        assertEquals(listOf(blue), change.notes(2))
        assertFalse(change.busy)
    }

    @Test fun aRefusedChangeKeepsItsWords() {
        val change = changes().of("c1", order)
        change.type("Bigger")
        change.ask(2)
        change.refuse("This task is gone")
        assertEquals("Bigger", change.text)
        assertEquals("This task is gone", change.refused)
    }

    @Test fun aFailedVersionIsTriedAgainAsItWas() {
        val change = changes().of("c1", order)
        change.pin(2, listOf(blue))
        change.follow(failed, 2)
        assertEquals("Group them", change.text)
        assertEquals(listOf(wider, blue), change.notes(2))
        change.pin(2, listOf(wider))
        val asked = change.ask(2)!!
        assertTrue(asked.again)
        change.took(asked)
        assertEquals("", change.text)
        assertTrue(change.notes(2).isEmpty())
    }

    @Test fun anEditedFailureIsANewChange() {
        val change = changes().of("c1", order)
        change.follow(failed, 2)
        change.type("Group them by day")
        assertFalse(change.ask(2)!!.again)
    }

    @Test fun aFailureThatIsOverTakesItsWordsAlong() {
        val change = changes().of("c1", order)
        change.follow(failed, 2)
        change.follow(null, 2)
        assertEquals("", change.text)
        assertTrue(change.notes(2).isEmpty())
    }

    @Test fun theServerGetsWhatItReads() {
        assertEquals(
            """{"op":"change","slug":"refunds","screen":"order","text":"Bigger","version":2,"notes":[""" +
                """{"state":"filled","x":0.0,"y":22.5,"under":"Pay","text":"Wider"}]}""",
            changeAct(order, 2, "Bigger", listOf(wider)).toString()
        )
        assertEquals(
            """{"op":"newest","slug":"refunds","screen":"order","version":1}""",
            newestAct(order, 1).toString()
        )
        assertEquals("""{"op":"draw","text":"A list"}""", drawAct("A list").toString())
    }

    @Test fun theServerSaysThatASketchIsDrawn() {
        val said = """{"type":"sketch","card":"c1","slug":"refunds","screen":"order","version":3,"state":"done"}"""
        assertEquals(ServerMessage.Sketch("c1", "refunds", "order"), parseMessage(said))
    }
}
