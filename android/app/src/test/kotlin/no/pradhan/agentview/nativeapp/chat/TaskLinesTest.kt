package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.StatusStep
import no.pradhan.agentview.nativeapp.chat.transcript.Work
import no.pradhan.agentview.nativeapp.chat.transcript.shownSteps
import no.pradhan.agentview.nativeapp.chat.transcript.stepsLabel
import no.pradhan.agentview.nativeapp.chat.transcript.stepsToolsDot
import no.pradhan.agentview.nativeapp.chat.transcript.taskLinesEmpty
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskLinesTest {
    private val none = Work(0, 0, 0, 0, 0, 0.0)
    private val steps = listOf(StatusStep("a", "Read", true), StatusStep("b", "Write", false))
    private fun fold(
        work: Work = none,
        steps: List<StatusStep> = emptyList()
    ) = FoldRow.Fold("f", emptyList(), work, true, steps)

    @Test fun finishedTurnsShowOnlyDoneStepsAndCountThem() {
        assertEquals(steps, shownSteps(fold(steps = steps), true))
        assertEquals(steps.take(1), shownSteps(fold(steps = steps), false))
        assertEquals("Tasks · 1 of 2", stepsLabel(steps))
        assertEquals("1 task", stepsLabel(steps.take(1)))
    }

    @Test fun emptyAndDotFollowToolsAndSteps() {
        assertTrue(taskLinesEmpty(fold(), emptyList(), ""))
        assertFalse(taskLinesEmpty(fold(), emptyList(), "hmm"))
        val tools = none.copy(tools = 3)
        assertTrue(stepsToolsDot(fold(tools), steps))
        assertFalse(stepsToolsDot(fold(), steps))
    }
}
