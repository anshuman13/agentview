package no.pradhan.agentview.nativeapp.chat

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.chat.transcript.Claim
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.Proposal
import no.pradhan.agentview.nativeapp.chat.transcript.StatusStep
import no.pradhan.agentview.nativeapp.chat.transcript.UsedClaim
import no.pradhan.agentview.nativeapp.chat.transcript.Work
import no.pradhan.agentview.nativeapp.chat.transcript.proposalLine
import no.pradhan.agentview.nativeapp.chat.transcript.shownSteps
import no.pradhan.agentview.nativeapp.chat.transcript.stepsLabel
import no.pradhan.agentview.nativeapp.chat.transcript.stepsToolsDot
import no.pradhan.agentview.nativeapp.chat.transcript.taskLinesEmpty
import no.pradhan.agentview.nativeapp.chat.transcript.usedClaim
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskLinesTest {
    private val none = Work(0, 0, 0, 0, 0, 0.0)
    private val steps = listOf(StatusStep("a", "Read", true), StatusStep("b", "Write", false))
    private fun fold(
        work: Work = none,
        steps: List<StatusStep> = emptyList(),
        claims: List<Claim> = emptyList()
    ) = FoldRow.Fold(
        "f",
        emptyList(),
        work,
        true,
        steps,
        claims = claims
    )
    private fun fact(
        id: String,
        vararg f: Pair<String, String>,
        deleted: Boolean = false
    ) = Row(
        "facts",
        id,
        WORK,
        deleted = deleted,
        f = f.associate {
            it.first to JsonPrimitive(it.second)
        }
    )

    @Test fun finishedTurnsShowOnlyDoneStepsAndCountThem() {
        assertEquals(steps, shownSteps(fold(steps = steps), true))
        assertEquals(steps.take(1), shownSteps(fold(steps = steps), false))
        assertEquals("Tasks · 1 of 2", stepsLabel(steps))
        assertEquals("1 task", stepsLabel(steps.take(1)))
    }

    @Test fun emptyAndDotFollowToolsStepsAndChips() {
        assertTrue(taskLinesEmpty(fold(), emptyList(), ""))
        assertFalse(taskLinesEmpty(fold(), emptyList(), "hmm"))
        val tools = none.copy(tools = 3)
        assertTrue(stepsToolsDot(fold(tools), steps))
        assertFalse(stepsToolsDot(fold(tools, claims = listOf(Claim("c", "x", ""))), steps))
        assertFalse(stepsToolsDot(fold(), steps))
    }

    @Test fun usedClaimNotesWhereAndStateAndOpensLiveOnes() {
        val c = Claim("c1", "Deploys on Friday", "Releases")
        assertEquals(UsedClaim("Deploys on Friday (Releases · Gone)", null), usedClaim(emptyList(), c))
        val live = fact("c1")
        assertEquals(UsedClaim("Deploys on Friday (Releases)", live), usedClaim(listOf(live), c))
        val retired = fact("c1", "state" to "retired")
        assertEquals("Deploys on Friday (Releases · Retired)", usedClaim(listOf(retired), c).text)
        assertNull(usedClaim(listOf(fact("c1", deleted = true)), c).open)
        assertEquals("Ship it (Not synced yet)", proposalLine(emptyList(), Proposal("p", "Ship it")))
    }
}
