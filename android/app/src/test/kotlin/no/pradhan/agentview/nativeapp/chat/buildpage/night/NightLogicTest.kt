package no.pradhan.agentview.nativeapp.chat.buildpage.night

import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.BuildTry
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NotBuilt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val NOW = 1_000_000L
private const val DAY = 86_400_000L

// When the page asks you nothing, and what it offers for what was not built.
class NightLogicTest {
    private val both = listOf("build_rest", "set_aside")
    private val failed = NotBuilt("Connection lost", acts = both)
    private val mute = BuildPart("a", "Mute a chat", tasks = listOf(1), notBuilt = failed)
    private val share = BuildPart("b", "Share a chat", tasks = listOf(2))
    private val tried = BuildTask(1, "One", "blocked", tries = listOf(BuildTry(1)), notBuilt = failed)
    private val build = EngineBuild("b", state = "running", parts = listOf(mute, share), tasks = listOf(tried))

    @Test fun aNightAsksNothingUntilItsStopTimeOrAReason() {
        assertTrue(isNight(build.copy(until = NOW + 1), NOW))
        assertFalse(isNight(build.copy(until = NOW), NOW))
        assertFalse(isNight(build.copy(until = NOW + 1, why = "Waits for your answer."), NOW))
        assertFalse(isNight(build, NOW))
        assertEquals("Paused.", nightLine(build.copy(until = NOW + 1, why = "Paused."), NOW))
        assertNull(nightLine(build.copy(until = NOW), NOW))
    }

    // Build the rest starts everything, so one of several cannot say Try again.
    @Test fun tryAgainIsOnlyForTheOneThatFailed() {
        assertEquals("Try again", missingFeature(build, mute, NOW)?.again)
        val two = build.copy(parts = listOf(mute, share.copy(notBuilt = failed)))
        assertEquals("Build the rest", missingFeature(two, mute, NOW)?.again)
        val fresh = build.copy(tasks = listOf(tried.copy(tries = emptyList())))
        assertEquals("Build the rest", missingFeature(fresh, mute, NOW)?.again)
    }

    @Test fun atTheWeeklyLimitItSaysFromWhen() {
        val full = NotBuilt("It was not started", from = (NOW + 2 * DAY).toDouble(), acts = listOf("set_aside"))
        val part = mute.copy(notBuilt = full)
        val missing = missingFeature(build.copy(parts = listOf(part)), part, NOW)!!
        assertNull(missing.again)
        assertTrue(missing.text, missing.text.startsWith("It was not started. It can go on from Saturday "))
        assertEquals(emptyList<Missing>(), missingNow(build.copy(parts = listOf(part)), emptySet(), NOW))
    }

    @Test fun theQuestionOfAFeatureComesFirst() {
        assertEquals(listOf("a"), missingNow(build, emptySet(), NOW).map { it.feature })
        assertEquals(emptyList<Missing>(), missingNow(build, setOf("a"), NOW))
        val out = mute.copy(notBuilt = NotBuilt("You left it out", out = true))
        assertNull(missingFeature(build, out, NOW))
    }
}
