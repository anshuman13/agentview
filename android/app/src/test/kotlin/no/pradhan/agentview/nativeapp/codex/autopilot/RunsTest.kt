package no.pradhan.agentview.nativeapp.codex.autopilot

import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveNow
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Round
import no.pradhan.agentview.nativeapp.net.RunDesign
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

class RunsTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun round(outcome: String) = Round(1, 0, outcome, "x")
    private fun run(
        id: String,
        state: String = "running",
        kind: String = "job",
        rounds: List<Round> = emptyList(),
        why: String = ""
    ) =
        ChatRun(
            id,
            kind,
            round = 4,
            nextAt = 14 * 3_600_000L + 20 * 60_000L,
            state = state,
            why = why,
            rounds = rounds,
            branch = "job/x"
        )

    @Test fun theBuildLineSaysWhenItTriesAgainAndWhenItChecks() {
        val build = run("b", kind = "build").copy(progress = "3 of 7", task = "Add the footer")
        assertEquals("Build: task 4 of 7", buildStep(build))
        val retry = "Retrying at 02:14, connection failed"
        val waits = build.copy(state = "paused", why = retry)
        assertEquals("Build: retrying at 02:14, connection failed", buildStep(waits))
        assertEquals("Paused \u00b7 $retry", runLine(waits))
        assertEquals("Build: paused", buildStep(waits.copy(why = "Paused by you")))
        assertEquals("Build: approve the spec", buildStep(waits.copy(why = BUILD_APPROVE)))
        assertEquals("Build: final check and review", buildStep(build.copy(phase = "check", progress = "7 of 7")))
        val design = build.copy(phase = "design", design = RunDesign("work", "design"))
        assertEquals("Build: drawing the design", buildStep(design))
        val look = design.copy(state = "paused", why = LOOK_AT_DESIGN)
        assertEquals("Build: look at the design", buildStep(look))
        assertTrue(hasDesign(design))
        assertFalse(hasDesign(design.copy(design = RunDesign("work", "picture"), phase = "task")))
    }

    @Test fun askLineIsTheSentenceOfAWaitingQuestionOrBlockedRound() {
        fun live(outcome: String?, needsYou: Boolean = true, line: String? = "Ship it?") = LiveRun(
            "r",
            needsYou = needsYou,
            outcome = outcome,
            line = line
        )
        assertEquals("Ship it?", askLine(live("question")))
        assertEquals("Ship it?", askLine(live("blocked")))
        assertEquals(null, askLine(live("progress")))
        assertEquals(null, askLine(live("done")))
        assertEquals(null, askLine(live("question", needsYou = false)))
        assertEquals(null, askLine(live("question", line = null)))
        assertEquals(null, askLine(null))
    }

    @Test fun loopNowTakesTheNewerOfStatusAndRound() {
        val r = run("a", rounds = listOf(Round(1, 400, "progress", "round"))).copy(startedAt = 100)
        assertEquals(
            LoopNow("Working", 500, "status", next = "a", stepsLeft = 2),
            loopNow(r, LiveNow("Working", 500, next = listOf("a", "b")))
        )
        assertTrue(
            Regex("Round 1 · \\d\\d:\\d\\d · progress: round").matches(loopNow(r, LiveNow("Working", 300)).title)
        )
        assertEquals("First round 14:20", loopNow(r.copy(rounds = emptyList()), LiveNow("Old", 50)).title)
    }
}
