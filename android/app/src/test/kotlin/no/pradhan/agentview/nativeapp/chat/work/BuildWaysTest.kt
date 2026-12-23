package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.coroutines.runBlocking
import no.pradhan.agentview.nativeapp.app.chatLink
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.app.parseDeepLink
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.finishedTurn
import no.pradhan.agentview.nativeapp.net.ChatRun
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// Where each way into a build lands, and what Back does there.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BuildWaysTest {
    private val fx = ChatFixture(readOnly = false)
    private val hub get() = fx.hub
    private val run = ChatRun("r", kind = "build", chatId = CHAT, spec = "a.md", phase = "task")
    private val view get() = buildView(run, hub.transcriptOf.value == CHAT)

    @Before fun show() = fx.show(finishedTurn())

    @After fun close() = fx.close()

    @Test fun anAppThatStartsAgainIsOnTheTasks() = assertEquals(BuildView.Tasks, view)

    // Sessions, the build card, the swipe and the arrows open a chat; a notification is a link.
    @Test fun everyWayToTheChatLandsOnItsTasks() {
        val ways = listOf<() -> Unit>(
            { hub.open(CHAT) },
            { hub.openOver(CHAT) },
            { runBlocking { hub.openSaved(CHAT) } },
            { parseDeepLink(chatLink(CHAT))!!.let { hub.open(it.chat!!, it.transcript) } }
        )
        for (way in ways) {
            hub.showTranscript(CHAT)
            way()
            assertEquals(BuildView.Tasks, view)
        }
    }

    @Test fun aSentMessageLandsOnTheTranscript() {
        hub.submit("Hide the text", steer = false) {}
        assertEquals(BuildView.Transcript, view)
    }

    @Test fun aMessageFromAnotherPageLandsOnTheTranscript() {
        hub.askChat("Fix this comment")
        hub.link.value!!.let { hub.open(it.chat!!, it.transcript) }
        assertEquals(BuildView.Transcript, view)
    }

    @Test fun backGoesToTheTasksAndThenLeaves() {
        hub.showTranscript(CHAT)
        hub.findRequest.value = FindRequest(CHAT, "greet", null)
        assertTrue(hub.backToTasks(view))
        assertEquals(BuildView.Tasks, view)
        assertNull(hub.findRequest.value)
        assertFalse(hub.backToTasks(view))
    }
}
