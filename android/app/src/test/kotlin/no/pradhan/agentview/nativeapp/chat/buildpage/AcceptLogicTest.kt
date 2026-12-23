package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.EndPart
import no.pradhan.agentview.nativeapp.net.EngineBuild
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AcceptLogicTest {
    // The build is read again a moment after an answer, so the screen just answered still waits in it.
    @Test fun anAnswerGoesOnToAnotherScreenThatWaits() {
        val screens = listOf(
            BuildScreen("a", waits = true),
            BuildScreen("b", accepted = true),
            BuildScreen("small"),
            BuildScreen("c", waits = true)
        )
        val build = EngineBuild("r", screens = screens)
        assertEquals("c", nextWaiting(build, "a"))
        assertEquals("a", nextWaiting(build, "c"))
        assertNull(nextWaiting(build.copy(screens = screens.take(2)), "a"))
    }

    @Test fun aPartIsAcceptedOnceAllItsScreensAre() {
        val good = BuildScreen("a", part = "list", accepted = true)
        val waits = BuildScreen("b", part = "list", waits = true)
        val part = EndPart("list", state = "done")
        assertEquals("Accepted", partWord(part, listOf(good, BuildScreen("small", part = "list"))))
        assertEquals("Built", partWord(part, listOf(good, waits)))
        assertEquals("Built", partWord(part, emptyList()))
        assertEquals("Partly built", partWord(part.copy(state = "partly"), listOf(good)))
    }
}
