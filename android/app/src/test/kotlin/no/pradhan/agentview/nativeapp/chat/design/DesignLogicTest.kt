package no.pradhan.agentview.nativeapp.chat.design

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_BUILT
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_DESIGN
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.BuiltScreen
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.DesignDifference
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.DesignPicture
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.RunDesign
import no.pradhan.agentview.nativeapp.net.ScreenVersion
import no.pradhan.agentview.nativeapp.net.SentBack
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.sendAct
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The rules shared with the desktop, on the cases of shared/fixtures/design-step.json, and the phone's own.
class DesignLogicTest {
    private val fixture = protocolJson.parseToJsonElement(
        File("../../shared/fixtures/design-step.json").readText()
    ).jsonObject
    private val base = fixture.getValue("base").jsonObject

    private fun cases(name: String) = fixture.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.contentOrNull
    private fun JsonObject.number(key: String) = this[key]?.jsonPrimitive?.intOrNull
    private fun JsonObject.flag(key: String) = getValue(key).jsonPrimitive.boolean

    // A case's design over the base one; its null removes a field.
    private fun design(over: JsonElement? = null): BuildDesign {
        val fields = base + (over?.jsonObject ?: emptyMap())
        return protocolJson.decodeFromJsonElement(
            BuildDesign.serializer(),
            JsonObject(fields.filterValues { it !is JsonNull })
        )
    }

    @Test fun countsTheScreens() = cases("counted").forEach { c ->
        val screens = c.getValue("changes").jsonArray.mapIndexed { i, change ->
            DesignScreen("s$i", change = change.jsonPrimitive.content)
        }
        assertEquals(c.text("want"), countedScreens(screens))
    }

    private fun said(body: DesignBody): Pair<String, Int?> = when (body) {
        DesignBody.Choose -> "choose" to null
        DesignBody.Compare -> "compare" to null
        DesignBody.Empty -> "empty" to null
        is DesignBody.Drawing -> "drawing" to body.version
        is DesignBody.Unfinished -> "unfinished" to body.version
        is DesignBody.Version -> "version" to body.version.version
    }

    private fun picked(c: JsonObject) =
        (c["pick"] as? JsonObject)?.let { Pick(it.text("screen").orEmpty(), it.number("version")) }

    @Test fun showsTheRightScreenAndVersion() = cases("body").forEach { c ->
        val d = design(c["design"])
        val pick = picked(c)
        val want = c.getValue("want").jsonObject
        val name = c.text("name")
        assertEquals(name, want.text("screen"), pickedScreen(d, pick)?.id)
        assertEquals(name, want.text("body") to want.number("version"), said(designBody(d, c.flag("running"), pick)))
    }

    @Test fun aFinishedVersionSaysWhatHappensToItsScreen() = cases("note").forEach { c ->
        assertEquals(c.text("name"), c.text("want"), turnNote(design(c["design"]), c.flag("running"), picked(c)))
    }

    @Test fun onlyAScreenBeingDrawnLocksItsApproval() = cases("locked").forEach { c ->
        val d = design(c["design"])
        val s = checkNotNull(pickedScreen(d, picked(c)))
        assertEquals(c.text("name"), c.text("want"), approveLock(d, s, c.flag("running")))
    }

    @Test fun anApprovalGoesOnToTheNextScreen() = cases("next").forEach { c ->
        val next = nextScreen(design(c["design"]), c.flag("running"), c.text("approved").orEmpty())
        assertEquals(c.text("name"), c.text("want"), next?.id)
    }

    @Test fun aStateTheVersionLacksIsItsFirst() = cases("state").forEach { c ->
        val states = c.getValue("states").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(c.text("want"), shownState(DesignVersion(1, states = states), c.text("picked").orEmpty()))
    }

    private val notes = notesOn(design().screens.first(), 2)

    @Test fun aTapOnAPinOpensItsNote() = cases("near").forEach { c ->
        val (x, y) = listOf("x", "y").map { c.getValue(it).jsonPrimitive.double }
        assertEquals(c.number("want"), nearNote(notes, c.text("state").orEmpty(), Spot(x, y, Reach(NEAR, NEAR))))
    }

    @Test fun notesAreWrittenChangedAndRemoved() = cases("written").forEach { c ->
        val note = notes.first().copy(text = c.text("text").orEmpty())
        val want = c.getValue("want").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(c.text("name"), want, writtenNotes(notes, c.number("at"), note).map { it.text })
    }

    @Test fun theFootSaysWhatComesNext() = cases("foot").forEach { c ->
        val d = design(c["design"])
        assertEquals(c.text("name"), c.text("want"), designFoot(d, c.flag("running"), pickedScreen(d, picked(c))))
    }

    @Test fun aTurnThatLeftNothingIsTriedAgain() = cases("stuck").forEach { c ->
        val run = ChatRun("r1", kind = "build", state = c.text("state").orEmpty(), why = c.text("why").orEmpty())
        assertEquals(c.text("name"), c.flag("want"), isStuck(design(c["design"]), run))
    }

    @Test fun anApprovalAndACommandGoAsTyped() = cases("asksForVersion").forEach { c ->
        assertEquals(c.text("text"), c.flag("want"), asksForVersion(c.text("text").orEmpty()))
    }

    private val waiting = ChatRun(
        "r1",
        kind = "build",
        chatId = "c",
        state = "paused",
        why = LOOK_AT_DESIGN,
        design = RunDesign("work", "design")
    )

    @Test fun onlyTheNewestBuildCounts() {
        val old = waiting.copy(id = "r0")
        assertEquals("r1", designRun(listOf(old, waiting), "c")?.id)
        assertNull(designRun(listOf(old, waiting.copy(design = null)), "c"))
        assertNull(designRun(listOf(waiting), "other"))
    }

    @Test fun startDesignStandsBesideBuildAll() {
        assertTrue(offersDesign(waiting.copy(why = BUILD_APPROVE)))
        assertFalse(offersDesign(waiting))
        assertFalse(offersDesign(waiting.copy(why = BUILD_APPROVE, design = null)))
    }

    @Test fun theTitleCountsApprovedScreensWhileTheyAreDesigned() {
        assertEquals("Design, 1 of 2", stepText(design()))
        assertEquals("Spec", stepText(design().copy(step = "spec")))
    }

    private val work = design().screens.first().copy(approved = 2, waits = true)

    @Test fun compareShowsFirstWhatWaits() {
        val back = work.copy(id = "back", back = SentBack("Wider"))
        val done = work.copy(id = "done", accepted = true)
        val d = design().copy(step = "compare", screens = listOf(done, back, work))
        assertEquals("work", comparedScreen(d, null)?.id)
        assertEquals("done", comparedScreen(d, Pick("done"))?.id)
    }

    @Test fun compareSaysAndAsksWhatTheDesktopDoes() = cases("compare").forEach { c ->
        val d = design(c["design"])
        val look = waiting.copy(why = LOOK_AT_BUILT)
        val s = checkNotNull(comparedScreen(d, c.text("pick")?.let { Pick(it) }))
        val want = c.getValue("want").jsonObject
        val said = listOf(s.id, designedLabel(s), compareFoot(d, s))
        assertEquals(c.text("name"), listOf("screen", "label", "foot").map { want.text(it) }, said)
        assertEquals(c.text("name"), want.flag("asks"), takesLook(s, look, false))
        assertFalse(takesLook(s, look, true))
    }

    @Test fun aComparisonThatStoppedIsTriedAgain() {
        assertTrue(compareStopped(waiting.copy(why = "The last turn failed")))
        assertFalse(compareStopped(waiting.copy(why = LOOK_AT_BUILT)))
        assertFalse(compareStopped(waiting.copy(state = "running", why = "")))
    }

    @Test fun aMissingPictureHasItsReason() {
        assertEquals("The app did not start", missingPicture(BuiltScreen(problem = "The app did not start")))
        assertEquals("There is no picture of this state", missingPicture(BuiltScreen()))
        val light = DesignPicture("empty", "light", "a.png")
        assertEquals(light, pictureOf(listOf(light), "empty", dark = true))
        assertNull(pictureOf(listOf(light), "filled", dark = false))
        val built = BuiltScreen(listOf(light), listOf(DesignDifference("filled", text = "Too wide")))
        assertEquals(emptyList<String>(), builtStates(work))
        // An approved state without a picture is there too, with its reason.
        val drawn = work.copy(versions = listOf(DesignVersion(2, states = listOf("filled", "failed"))))
        assertEquals(listOf("filled", "empty", "failed"), builtStates(drawn.copy(built = built)))
        assertTrue(needsNote(work))
        assertFalse(needsNote(work.copy(built = built)))
    }

    // The server refuses a note without its place, and 0 is a place.
    @Test fun aNoteOnTheEdgeKeepsItsPlace() {
        val act = sendAct(ScreenVersion("work", 2), "", listOf(DesignNote("filled", 0.0, 0.0, "", "Move it")))
        assertEquals(
            """{"op":"send","screen":"work","version":2,"text":"",""" +
                """"notes":[{"state":"filled","x":0.0,"y":0.0,"under":"","text":"Move it"}]}""",
            act.toString()
        )
    }
}

// The desktop's reach (rules.rs NEAR); a finger's is larger.
private const val NEAR = 1.5
