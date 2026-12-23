package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.composer.ChecklistItem
import no.pradhan.agentview.nativeapp.chat.running.RunningFacts
import no.pradhan.agentview.nativeapp.chat.running.lastOutput
import no.pradhan.agentview.nativeapp.chat.running.runningWork
import no.pradhan.agentview.nativeapp.chat.work.Families
import no.pradhan.agentview.nativeapp.net.BackgroundShell
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveTodos
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RunningLogicTest {
    private val me = LiveChat("me", sessionId = "s-me")
    private fun build(state: String, chat: String? = null, run: String? = null) =
        SpawnedBuild(chat, run, "s-$state", "export page", state, done = 2, total = 11, round = "Moved the button")

    @Test fun countsWhatRunsInThisChat() {
        val work = runningWork(
            RunningFacts(
                me.copy(agentList = listOf(LiveAgent("a", "Read the docs", startedAt = 7), LiveAgent("b"))),
                shells = listOf(BackgroundShell("t1"), BackgroundShell("t2", endedAt = 5), BackgroundShell("t3")),
                builds = listOf(build("running"), build("stopped"))
            )
        )
        assertEquals("2 agents, 1 build, 2 commands", work.here)
        assertEquals(listOf("Read the docs", "Sub-agent"), work.agents.map { it.title })
        assertEquals(listOf(7L, 0L), work.agents.map { it.startedAt })
        assertFalse(work.agents.any { it.loaded })
        assertFalse(work.needsYou)
    }

    @Test fun theChatsOwnBuildIsNotOnTheLineButOtherWorkIs() {
        val run = ChatRun("r", kind = "build", chatId = "me", progress = "2 of 9")
        val helper = LiveAgent("h", "Task 3: Draw the table")
        val facts = RunningFacts(me.copy(agentList = listOf(helper), todos = LiveTodos(1, 3)), true, runs = listOf(run))
        val alone = runningWork(facts)
        assertEquals("" to listOf("h"), alone.here to alone.allAgents.map { it.id })
        val more = facts.copy(
            chat = facts.chat.copy(agentList = listOf(helper, LiveAgent("a", "Read the docs"))),
            shells = listOf(BackgroundShell("t"))
        )
        assertEquals("1 agent, 1 command", runningWork(more).here)
        assertEquals("2 agents, 1 command", runningWork(more.copy(runs = listOf(run.copy(state = "done")))).here)
    }

    @Test fun aStartedBuildSaysItsTaskWhileNothingElseRuns() {
        val facts = RunningFacts(me, builds = listOf(build("running")))
        assertEquals("Build: task 3 of 11", runningWork(facts).here)
        assertEquals("1 build, 1 command", runningWork(facts.copy(shells = listOf(BackgroundShell("t")))).here)
    }

    @Test fun aBuildShowsItsTaskAndOneThatNeedsYouComesFirst() {
        val work = runningWork(
            RunningFacts(
                me,
                builds = listOf(build("running", "b1", "r1"), build("running"), build("approval")),
                runs = listOf(ChatRun("r1", task = "Draw the table (R1, R3)"))
            )
        )
        assertEquals(
            listOf(
                "Waiting for approval · 11 tasks",
                "Running · Task 3 of 11 · Draw the table",
                "Running · Task 3 of 11 · Moved the button"
            ),
            work.builds.map { it.line }
        )
        assertTrue(work.needsHere)
    }

    @Test fun aBuildsOpenQuestionCountsHereAndNotAmongTheOthers() {
        val asks = LiveChat("b1", running = true, pending = 1)
        val work = runningWork(RunningFacts(me, builds = listOf(build("running", "b1")), chats = listOf(me, asks)))
        assertEquals("Needs you · Task 3 of 11 · Moved the button", work.builds.single().line)
        assertEquals(listOf(true, false), listOf(work.needsHere, work.needsElsewhere))
        assertEquals("", work.elsewhere)
    }

    @Test fun sideChatsCountWhileTheyRunOrHaveANewAnswer() {
        val chats = listOf(
            LiveChat("a", "What does the cache cost?", sessionId = "s-a", sideOf = "s-me", lastActive = 9),
            LiveChat("b", sessionId = "s-b", running = true),
            LiveChat("c", "Find slow lists", sessionId = "s-c", sideOf = "s-me", running = true)
        )
        val sides = Families(emptyList(), chats + me).sidesOf(me)
        val work = runningWork(RunningFacts(me, sides = sides, chats = chats))
        assertEquals(listOf("c" to "Working", "a" to "Answered"), work.sides.map { it.id to it.state })
        assertEquals("1 side chat", work.here)
        assertEquals("1 chat running", work.elsewhere)
        val unread = runningWork(RunningFacts(me, sides = sides.map { it.copy(unseen = it.id == "a") }, chats = chats))
        assertEquals("2 side chats", unread.here)
    }

    @Test fun anotherChatThatNeedsYouGoesBeforeTheRunningOnes() {
        val running = LiveChat("a", running = true)
        val asks = LiveChat("b", running = true, pending = 1)
        fun elsewhere(vararg chats: LiveChat) = runningWork(RunningFacts(me, chats = listOf(me) + chats))
        assertEquals("1 chat running", elsewhere(running).elsewhere)
        assertEquals("1 needs you", elsewhere(running, asks).elsewhere)
        assertEquals("2 need you", elsewhere(asks, asks.copy(id = "c")).elsewhere)
        assertTrue(elsewhere(running, asks).needsYou)
        assertFalse(elsewhere(running).needsYou)
    }

    @Test fun theToDoListIsOnTheLineOnlyWhileNothingElseRuns() {
        val list = listOf(ChecklistItem("Read", "", "completed"), ChecklistItem("Test", "", "pending"))
        val facts = RunningFacts(me, running = true, checklist = list)
        assertEquals("To do 1 of 2", runningWork(facts).here)
        assertEquals("1 command", runningWork(facts.copy(shells = listOf(BackgroundShell("t")))).here)
        val stopped = runningWork(facts.copy(running = false))
        assertEquals("" to 2, stopped.here to stopped.todo?.total)
        val notLoaded = runningWork(RunningFacts(me.copy(todos = LiveTodos(2, 5)), running = true))
        assertEquals("To do 2 of 5", notLoaded.here)
    }

    @Test fun aCommandShowsItsNewestLine() {
        assertEquals("812 pass", lastOutput(BackgroundShell("t", output = "running\n 812 pass \n\n")))
        assertEquals("No output yet", lastOutput(BackgroundShell("t")))
    }
}
