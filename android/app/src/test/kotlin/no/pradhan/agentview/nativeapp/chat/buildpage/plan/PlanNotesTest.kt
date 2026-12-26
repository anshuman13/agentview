package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.chat.design.Reach
import no.pradhan.agentview.nativeapp.chat.design.Spot
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.net.PlanScreen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val STATE = "normal"

// What is sent for the spots you point at on a plan's drawings.
class PlanNotesTest {
    private val screen = PlanScreen("list", "List", version = 1)
    private val part = PlanPart("staff", "Staff", screens = listOf(screen))
    private var plan = BuildPlan("refunds", parts = listOf(part))
    private val sent = mutableListOf<JsonObject>()
    private var takes = true
    private val notes = PlanNotes({ plan }) { act, done ->
        sent += act
        done(takes)
    }

    private fun tap(x: Double) = notes.tap(part, screen, STATE, Spot(x, 10.0, Reach(2.0, 2.0)))

    private fun ops() = sent.map { it.getValue("op").jsonPrimitive.content }

    private fun send(text: String): Boolean {
        var ok = false
        notes.send(part, text) { ok = it }
        return ok
    }

    @Test fun theNextSpotPinsTheOneBefore() {
        tap(10.0)
        notes.typedOn(part).text = "Bigger"
        tap(50.0)
        assertEquals(listOf(1, 2), notes.pins(screen, STATE).map { it.n })
        assertEquals(1, notes.unsent(part))
        notes.typedOn(part).text = "Blue"
        assertEquals(true, send("Blue"))
        assertEquals(listOf("notes", "notes", "change"), ops())
        assertEquals(2, sent[1].getValue("notes").jsonArray.size)
        // The words are in the notes already.
        assertEquals("", sent[2].getValue("text").jsonPrimitive.content)
        assertEquals("list", sent[2].getValue("screen").jsonPrimitive.content)
        assertEquals(0, notes.unsent(part))
    }

    @Test fun buildAllWaitsForANoteFromItsFirstWord() {
        assertNull(notes.waits(plan))
        tap(10.0)
        assertNull(notes.waits(plan))
        notes.typedOn(part).text = "Bigger"
        val one = "Build all waits until your note is sent or removed"
        assertEquals(one, notes.waits(plan))
        tap(50.0)
        assertEquals(one, notes.waits(plan))
        assertEquals(true, send(""))
        assertNull(notes.waits(plan))
        assertEquals("Not ready", notes.waits(plan.copy(waits = "Not ready")))
    }

    @Test fun aSpotWithoutWordsLeavesNothing() {
        tap(10.0)
        tap(50.0)
        notes.drop()
        assertEquals(0, notes.pins(screen, STATE).size)
        assertEquals(emptyList<String>(), ops())
        assertEquals(true, send("Shorter"))
        assertEquals("staff", sent.single().getValue("part").jsonPrimitive.content)
    }

    @Test fun aRefusedNoteStaysInTheBox() {
        tap(10.0)
        notes.typedOn(part).text = "Bigger"
        takes = false
        assertEquals(false, send("Bigger"))
        assertEquals(listOf("notes"), ops())
        assertEquals("Bigger", notes.typedOn(part).text)
        assertEquals(listOf(1), notes.pins(screen, STATE).map { it.n })
    }

    @Test fun wordsOutliveTheDrawingTheyWereAbout() {
        tap(10.0)
        notes.typedOn(part).text = "Bigger"
        plan = plan.copy(parts = listOf(part.copy(screens = listOf(screen.copy(version = 2)))))
        notes.settle()
        assertNull(notes.writing)
        assertEquals("Bigger", notes.typedOn(part).text)
    }
}
