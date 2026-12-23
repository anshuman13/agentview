package no.pradhan.agentview.nativeapp.codex.autopilot

import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveNow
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

    @Test fun aRunSaysWhyItIsPaused() {
        assertEquals("Job \u00b7 job/x", runLine(run("j")))
        assertEquals("Paused \u00b7 blocked", runLine(run("j", state = "paused", why = "blocked")))
        assertEquals("Paused", runLine(run("j", state = "paused")))
    }

    @Test fun aRunningBuildNamesTheStepItIsOnWithoutATask() {
        val build = run("b", kind = "build").copy(phase = "check")
        assertEquals("Final check and review", phaseStep(build))
        assertEquals(null, phaseStep(build.copy(phase = "task")))
        assertEquals(null, phaseStep(build.copy(state = "paused")))
        val design = build.copy(phase = "design", design = RunDesign("work", "design"))
        assertTrue(hasDesign(design))
        assertFalse(hasDesign(design.copy(design = RunDesign("work", "picture"), phase = "task")))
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
