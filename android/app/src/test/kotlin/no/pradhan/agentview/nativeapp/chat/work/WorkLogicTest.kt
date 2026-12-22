package no.pradhan.agentview.nativeapp.chat.work

import no.pradhan.agentview.nativeapp.chat.transcript.ChatPlace
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.placeAt
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Round
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.SubChat
import no.pradhan.agentview.nativeapp.net.SubChatCommit
import no.pradhan.agentview.nativeapp.workspace.specTasks
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WorkLogicTest {
    private val main = LiveChat("m", "Trip plan", sessionId = "s2", firstSession = "s1")
    private val saved = listOf(
        SavedSession("s1", "Trip", members = listOf("s1", "s2"), buildMembers = listOf("b2")),
        SavedSession("q2", "Cost", sideOf = "s2")
    )
    private val live = listOf(
        main,
        LiveChat("b1", sessionId = "b1", spawnedBy = "s1"),
        LiveChat("q1", sessionId = "q1", sideOf = "s1"),
        LiveChat("b2", sessionId = "b2"),
        LiveChat("q2", sessionId = "q2"),
        LiveChat("x", sessionId = "x")
    )
    private fun over(id: String) = Families(saved, live).over(live.first { it.id == id })

    @Test fun buildsAndSideChatsAreCountedApartAlsoAfterAClearAndARestart() {
        assertEquals(Over("s1", "Trip plan", 1, 2, null, "b2"), over("b1"))
        assertEquals(Over("s1", "Trip plan", 2, 2, "b1", null), over("b2"))
        assertEquals(Over("s1", "Trip plan", 1, 2, null, "q2", true), over("q1"))
        assertEquals(Over("s2", "Trip plan", 2, 2, "q1", null, true), over("q2"))
        assertEquals(listOf("q1", "q2"), Families(saved, live).sidesOf(main).map { it.id })
        assertNull(over("m"))
        assertNull(over("x"))
    }

    @Test fun aParentThatIsNotListedStillHasALineBack() {
        val alone = LiveChat("b", sessionId = "b", spawnedBy = "gone")
        assertEquals(Over("gone", ANOTHER_CHAT), Families(emptyList(), listOf(alone)).over(alone))
    }

    private fun brief(n: Int) = "Build run, task $n of 4. Read a.md"
    private fun sub(n: Int, line: String, task: String? = null, commit: String? = null) =
        SubChat("t$n", brief(n), 0, Round(n, line = line, task = task), commit?.let { SubChatCommit(it, line) })

    @Test fun aRoundThatNamesItsTaskGoesToItWhateverTheOrder() {
        val spec = specTasks("- [x] One\n- [ ] Two\n- [x] Three\n- [ ] Four")
        val subs = listOf(sub(1, "Did one", "One", "aaaaaaaaaa"), sub(2, "Did three", "Three"))
        assertEquals(
            listOf(
                BuildTask("One", TaskState.Done, "Did one", "aaaaaaa Did one"),
                BuildTask("Two", TaskState.Doing),
                BuildTask("Three", TaskState.Done, "Did three"),
                BuildTask("Four", TaskState.Waiting)
            ),
            buildTasks(spec, subs, working = true)
        )
        assertEquals(TaskState.Waiting, buildTasks(spec, subs, working = false)[1].state)
    }

    @Test fun anOlderRoundCountsOnlyWhileTheTasksWereDoneInOrder() {
        val spec = specTasks("- [x] One\n- [ ] Two\n- [x] Three\n- [ ] Four")
        val results = buildTasks(spec, listOf(sub(1, "Did one"), sub(3, "Unsure")), working = false).map { it.result }
        assertEquals(listOf("Did one", "", "", ""), results)
    }

    @Test fun aPlaceKeepsItsRowAndThePromptOfItsTurn() {
        val list = listOf(
            FoldRow.Row(Item.Assistant("a2", "", false)),
            FoldRow.Row(Item.User("u2", "", 0, false, false)),
            FoldRow.Row(Item.User("u1", "", 0, false, false))
        )
        assertEquals(ChatPlace("a2", 12, "u2"), placeAt(list, "a2", 12))
        assertNull(placeAt(list, "working", 0))
    }
}
