package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.coroutines.runBlocking
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.HOME
import no.pradhan.agentview.nativeapp.app.History
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.app.chatLink
import no.pradhan.agentview.nativeapp.app.hub.chatPlace
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.app.hub.goBack
import no.pradhan.agentview.nativeapp.app.hub.showTranscript
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.app.parseDeepLink
import no.pradhan.agentview.nativeapp.app.placeFor
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.finishedTurn
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.ServerMessage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
    private val view get() = buildView(run, hub.history.value.top.transcript)

    @Before fun show() {
        fx.show(finishedTurn())
        hub.store.handle(ServerMessage.Runs(listOf(run)))
        hub.openOver(CHAT)
    }

    @After fun close() = fx.close()

    @Test fun anAppThatStartsAgainIsOnTheTasks() = assertEquals(BuildView.Tasks, view)

    // Sessions, the build card, the swipe and the arrows open a chat; a notification is a link.
    @Test fun everyWayToTheChatLandsOnItsTasks() {
        val ways = listOf<() -> Unit>(
            { hub.openOver(CHAT) },
            { runBlocking { hub.openSavedOver(CHAT) } },
            { follow(parseDeepLink(chatLink(CHAT))!!) }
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
        follow(hub.link.value!!)
        assertEquals(BuildView.Transcript, view)
    }

    @Test fun backGoesToTheTasksAndThenLeaves() {
        hub.showTranscript(CHAT)
        hub.findRequest.value = FindRequest(CHAT, "greet", null)
        hub.goBack(twoPane = false)
        assertEquals(BuildView.Tasks, view)
        assertNull(hub.findRequest.value)
        hub.goBack(twoPane = false)
        assertEquals(HOME, hub.history.value.top)
    }

    // The pane beside a chat is Sessions already, so Back does not stop there.
    @Test fun inAWideWindowBackPassesSessions() {
        hub.move { History().tap(Tab.Tasks).tap(Tab.Sessions).go(hub.chatPlace(CHAT)) }
        hub.goBack(twoPane = true)
        assertEquals(Tab.Tasks, hub.history.value.top.tab)
    }

    @Test fun aChatWithoutABuildHasOneScreen() {
        hub.store.handle(ServerMessage.Runs(emptyList()))
        val before = hub.history.value
        hub.showTranscript(CHAT)
        assertEquals(before, hub.history.value)
    }

    private fun follow(link: DeepLink) = hub.go(placeFor(link, hub.chatPlace(CHAT, link.transcript))!!)
}
