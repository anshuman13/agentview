package no.pradhan.agentview.nativeapp.codex.told

import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.thread.ThreadOps
import no.pradhan.agentview.nativeapp.codex.toJson
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.coroutines.EmptyCoroutineContext

private const val SAID = "From now on I bring up access requests after 13:00."

class ToldTest {
    private fun told(id: String, about: String, time: String, state: String = "done", at: Long = HomeFixture.now) =
        Row(
            "thread",
            id,
            WORK,
            f = mapOf(
                "kind" to TELL,
                "state" to state,
                "at" to at,
                "answer" to SAID,
                "step" to """{"about":"$about","when":"$time","after":null,"never":0,"replaces":null}"""
            ).mapValues { toJson(it.value) }
        )

    private val access = told("a", "Access requests", "After 13:00")

    @Test fun onlyWhatStillHoldsIsOnThePage() {
        val news = told("n", "Mail with news", "Never", at = HomeFixture.now + 1)
        val gone = listOf("undone", "stopped", "replaced").map { told(it, "Old", "At once", it) }
        assertEquals(listOf("n", "a"), toldRows(gone + access + news, null).map { it.id })
        assertEquals(emptyList<Row>(), toldRows(listOf(access), PERSONAL))
        assertEquals("After 13:00. You said it on 22 December.", toldLine(access))
    }

    @Test fun removeAndItsUndoReachTheHub() = runTest {
        val store = CodexStore(this, { _, _ -> "{}" }, { "{}" }, { true }, {}, { 1 }, EmptyCoroutineContext)
        store.add(access)
        var undo: (() -> Unit)? = null
        fun row() = store.state.value.thread.single()
        removeTold(store, row()) { _, back -> undo = back }
        assertEquals("stopped", row().str("state"))
        assertEquals("Then I tell you about them as they come.", toldAnswer(row()))
        undo!!()
        assertEquals(SAID, toldAnswer(row()))
        ThreadOps(store).untell(row())
        assertEquals("undone", row().str("state"))
    }
}
