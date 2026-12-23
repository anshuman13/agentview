package no.pradhan.agentview.nativeapp.chat.work

import no.pradhan.agentview.nativeapp.chat.design.DesignAsk
import no.pradhan.agentview.nativeapp.chat.design.designAsk
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.CHOOSE_PATH
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_BUILT
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_DESIGN
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.RunDesign
import no.pradhan.agentview.nativeapp.net.ScreenVersion
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Which view a build's chat has, what its header, menu and first card say, and the card of a design that waits.
class BuildHeadTest {
    private val build = ChatRun("r", kind = "build", chatId = "c", spec = "a.md", phase = "task", progress = "6 of 12")
    private val drawing = build.copy(spec = null, phase = "design", design = RunDesign("brief", "design"))
    private val waits = drawing.copy(state = "paused", why = LOOK_AT_DESIGN, needsYou = true)
    private val approve = build.copy(phase = "spec", state = "paused", why = BUILD_APPROVE, needsYou = true)
    private val chat = LiveChat("c", running = true)

    @Test fun aBuildWithTasksOrAWaitingDesignHasBothViews() {
        for (run in listOf(build, waits, approve, build.copy(state = "done"), waits.copy(why = CHOOSE_PATH))) {
            assertEquals(run.why, BuildView.Tasks, buildView(run, asked = false))
            assertEquals(run.why, BuildView.Transcript, buildView(run, asked = true))
        }
    }

    @Test fun aBuildWithoutTasksHasOnlyItsTranscript() {
        val writing = build.copy(spec = null, phase = "spec")
        for (run in listOf(null, writing, writing.copy(spec = "a.md"), drawing)) {
            assertNull(buildView(run, asked = false))
            assertNull(buildView(run, asked = true))
        }
    }

    @Test fun theNewestBuildCounts() {
        val old = build.copy(id = "old", state = "done")
        assertEquals("r", chatBuild(listOf(old, drawing, build.copy(id = "x", chatId = "other")), "c")?.id)
        assertNull(chatBuild(listOf(build.copy(kind = "job")), "c"))
    }

    @Test fun theHeaderSaysWhatNeedsYouFirst() {
        fun says(run: ChatRun, live: LiveChat = chat) = buildStand(run, live, null).text
        assertEquals("Working", says(build))
        assertEquals("Working", says(build, chat.copy(running = false)))
        assertEquals("Needs you", says(build, chat.copy(pending = 1)))
        for (run in listOf(waits, approve, build.copy(state = "paused", why = LOOK_AT_BUILT))) {
            assertEquals("Needs you", says(run, chat.copy(running = false)))
        }
        assertEquals("Paused", says(build.copy(state = "paused", why = "Paused by you"), chat.copy(running = false)))
        assertEquals("Pausing", says(build.copy(pausing = true)))
        assertEquals("Drawing the design", says(drawing))
        val ended = build.copy(state = "done", why = "12 of 12 done, checks passed")
        assertEquals("Done", says(ended, chat.copy(running = false)))
        assertEquals("Stopped", says(ended.copy(why = "you stopped it"), chat.copy(running = false)))
    }

    @Test fun theMenuHasWhatTheRunningSheetHadForABuild() {
        assertEquals(BuildMenu(spec = true, design = false, pause = true, goOn = null, stop = true), buildMenu(build))
        assertFalse(buildMenu(build.copy(pausing = true)).pause)
        assertEquals(BuildMenu(spec = false, design = true, pause = false, goOn = null, stop = true), buildMenu(waits))
        assertEquals("Build all", buildMenu(approve).goOn)
        assertEquals("Resume", buildMenu(build.copy(state = "paused", why = "Paused by you")).goOn)
        val retry = build.copy(state = "paused", why = "Retrying at 02:14, connection failed")
        assertEquals("Try now", buildMenu(retry).goOn)
        val ended = buildMenu(build.copy(state = "done"))
        assertEquals(BuildMenu(spec = true, design = false, pause = false, goOn = null, stop = false), ended)
    }

    @Test fun whatNeedsYouStandsOverTheTasks() {
        assertEquals(FlowTop.Answer, flowTop(waits, asks = true, inTask = false))
        assertEquals(FlowTop.Design, flowTop(waits, asks = false, inTask = false))
        assertEquals(FlowTop.State, flowTop(approve, asks = false, inTask = false))
        assertNull(flowTop(build, asks = true, inTask = true))
        assertNull(flowTop(build, asks = false, inTask = false))
        assertEquals(FlowTop.Step, flowTop(build.copy(phase = "check"), asks = false, inTask = false))
        assertEquals(FlowTop.Result, flowTop(build.copy(state = "done"), asks = false, inTask = false))
    }

    @Test fun theBoxAsksForAChangeOnlyWhileADesignWaits() {
        assertEquals("Say what to change", buildHint(waits))
        assertEquals("Message the build", buildHint(build))
        assertNull(buildHint(drawing))
    }

    @Test fun anEndedBuildSaysItsResultOnce() {
        fun result(why: String, merged: Int) = buildResult(build.copy(state = "done", why = why), merged, 12)
        val all = "12 of 12 done, checks passed"
        assertEquals(BuildResult("All 12 tasks are done", "Checks passed"), result(all, 12))
        assertEquals(
            BuildResult("10 of 12 tasks are done", "The stop time: 2 not done, not checked"),
            result("The stop time: 10 of 12 done, 2 not done, not checked", 10)
        )
        assertEquals("You stopped it", result("you stopped it", 3).meta)
        assertNull(result("12 of 12 done", 12).meta)
    }

    private fun screen(id: String, vararg versions: Int, approved: Int? = null) = DesignScreen(
        id,
        "Screen $id",
        designed = true,
        versions = versions.map { DesignVersion(it) },
        approved = approved
    )

    private fun design(vararg screens: DesignScreen, shown: ScreenVersion? = ScreenVersion("a", 2)) =
        BuildDesign("r", step = "design", path = "design", screens = screens.toList(), shown = shown)

    @Test fun oneScreenIsApprovedAtTheVersionOnShow() {
        val ask = designAsk(waits, design(screen("a", 1, 2)))
        val want = DesignAsk(
            "Design \u00b7 version 2",
            "Screen a waits for your approval",
            ScreenVersion("a", 2)
        )
        assertEquals(want, ask)
        val older = design(screen("a", 1, 2), shown = ScreenVersion("a", 1))
        assertEquals(ScreenVersion("a", 1), designAsk(waits, older).approve)
        assertTrue(buildView(waits, asked = false) == BuildView.Tasks)
    }

    @Test fun whatOnlyThePageCanAskHasNoApprove() {
        assertNull(designAsk(waits, null).approve)
        assertNull(designAsk(waits, design(screen("a", 1, 2), shown = null)).approve)
        assertNull(designAsk(waits, design(screen("a"))).approve)
        val broken = screen("a").copy(versions = listOf(DesignVersion(2, problem = "Too large")))
        assertNull(designAsk(waits, design(broken)).approve)
        val two = designAsk(waits, design(screen("a", 1, 2), screen("b", 1, approved = 1)))
        assertEquals(DesignAsk("Design \u00b7 1 of 2 approved", "Screen a waits for your approval"), two)
        val both = designAsk(waits, design(screen("a", 1, 2), screen("b", 1)))
        assertEquals("2 screens wait for your approval", both.title)
        for (why in listOf(CHOOSE_PATH, LOOK_AT_BUILT)) {
            assertNull(designAsk(waits.copy(why = why), design(screen("a", 1, 2))).approve)
        }
    }
}
