package no.pradhan.agentview.nativeapp.chat

import android.provider.Settings
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.height
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.QueueHeld
import no.pradhan.agentview.nativeapp.net.ServerMessage
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// A chat with waiting messages, with a request, and as a build; images in src/test/screenshots.
@OptIn(ExperimentalRoborazziApi::class, ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChatStatesScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(mapOf("/api/chat/build-flow" to FLOW, "/api/chat/subchats" to "[]"), readOnly = false)
    private val host = ChatHost(fx.hub)

    // The running arc's turn is shared by every test in the process, so it must stand still.
    @Before fun still() {
        Settings.Global.putFloat(
            RuntimeEnvironment.getApplication().contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            0f
        )
    }

    @After fun close() = fx.close()

    private fun snap(name: String) {
        for (theme in listOf("light", "dark")) {
            host.theme = theme
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/chat_${name}_$theme.png")
        }
    }

    private val works = LiveChat(CHAT, "Add a footer", CWD, running = true, sessionId = CHAT, provider = "claude")

    private fun waiting(vararg texts: String): List<ChatEvent> {
        val e = Events()
        val turn = listOf(e.user("Add a footer to every page"), e.say("I will start with the shared layout."))
        return turn + texts.mapIndexed { i, t ->
            e.user(t).copy(id = "q$i", queued = true, midTurn = true, removable = true)
        }
    }

    private fun start(until: String) {
        rule.setContent { host.Content() }
        rule.waitUntilAtLeastOneExists(hasText(until, substring = true), WAIT_MS)
    }

    @Test fun oneMessageWaits() {
        fx.show(waiting("Also link the licence page"), works)
        start("next step")
        snap("waiting_one")
    }

    @Test fun twoMessagesWaitForSendNow() {
        val sent = waiting("Also link the licence page", "Like this [Image: /tmp/shots/footer.png] ")
        fx.show(sent, works.copy(running = false), QueueHeld())
        start("2 waiting")
        snap("waiting_two")
    }

    private val four = waiting(
        "Also link the licence page",
        "[Image: /tmp/shots/footer.png] ",
        "Keep the text small,\nand use the muted colour",
        "Then run the tests"
    )

    @Test fun fourMessagesWait() {
        fx.show(four, works)
        start("4 waiting")
        snap("waiting_four")
        rule.onNodeWithText("4 waiting").performClick()
        rule.waitUntilAtLeastOneExists(hasText("Then run the tests"), WAIT_MS)
        snap("waiting_sheet")
    }

    // A phone's height without its keyboard, and with the whole header, which is lower while you type.
    @Test
    @Config(qualifiers = "w393dp-h540dp-hdpi")
    fun halfStaysConversationAtLargeText() {
        fx.show(four, works)
        rule.setContent {
            val large = Density(LocalDensity.current.density, LARGE)
            CompositionLocalProvider(LocalDensity provides large) { host.Content() }
        }
        rule.waitUntilAtLeastOneExists(hasText("4 waiting"), WAIT_MS)
        val header = rule.onNodeWithText("Add a footer").getUnclippedBoundsInRoot().bottom
        val strip = rule.onNodeWithText("4 waiting").getUnclippedBoundsInRoot().top
        val share = (strip - header) / rule.onRoot().getUnclippedBoundsInRoot().height
        assertTrue("the conversation has $share", share >= HALF)
    }

    @Test fun aRequestTakesAReason() {
        val input = JsonObject(mapOf("command" to JsonPrimitive("rm -r build/cache")))
        val ask = Pending.Permission("p", "Bash", "Delete the build cache", "", input, true, false)
        fx.show(waiting(), works.copy(pending = 1), pending = listOf(ask))
        start("Why not")
        snap("request")
        rule.onNodeWithText("Why not", substring = true).performTextInput("Move it to the bin instead")
        snap("request_reason")
        rule.onNodeWithText("Deny").performClick()
        sends("""{"type":"permission","id":"p","allow":false,"note":"Move it to the bin instead"}""")
    }

    @Test fun aPlanGoesBackWithTheTypedReason() {
        val input = JsonObject(mapOf("plan" to JsonPrimitive("Add a footer.")))
        val ask = Pending.Permission("p", "ExitPlanMode", "Approve the plan", "", input, false, false)
        fx.show(waiting(), works.copy(pending = 1), pending = listOf(ask))
        start("What to change")
        rule.onNodeWithText("What to change").performTextInput("Only on the start page")
        rule.onNodeWithText("Keep planning").performClick()
        sends("""{"type":"permission","id":"p","allow":false,"note":"Only on the start page"}""")
    }

    @Test fun aQuestionTakesATypedAnswer() {
        val ask = Ask("Which colour?", "Colour", false, listOf(AskOption("Grey"), AskOption("Black")))
        fx.show(waiting(), works.copy(pending = 1), pending = listOf(Pending.Question("q", listOf(ask))))
        start("type your answer")
        rule.onNodeWithText("Or type your answer").performTextInput("The muted one")
        snap("question_typed")
        rule.onNodeWithText("Send answer").performClick()
        sends("""{"type":"answer","id":"q","answers":{"Which colour?":"The muted one"}}""")
    }

    private fun sends(body: String) = rule.waitUntil("sent $body, not ${fx.sent}", WAIT_MS) { body in fx.sent }

    private val build = ChatRun(
        "r",
        "build",
        ".agentview/specs/footer.md",
        chatId = CHAT,
        sessionId = CHAT,
        phase = "task",
        progress = "2 of 4",
        task = "Show the version"
    )

    private fun showBuild(run: ChatRun, live: LiveChat, events: List<ChatEvent> = waiting()) {
        fx.hub.store.handle(ServerMessage.Runs(listOf(run)))
        fx.show(events, live)
    }

    @Test fun aBuildsTasksShowTheirCommits() {
        fx.hub.buildTasks.value = CHAT
        showBuild(build, works)
        start("No commit")
        snap("build_commits")
    }

    @Test fun aBuildSaysWhenItTriesAgain() {
        val why = "Retrying at 02:14, connection failed"
        val live = works.copy(running = false, run = LiveRun("r", "build", "paused", why))
        showBuild(build.copy(state = "paused", why = why), live)
        start("02:14")
        snap("build_retry")
    }

    @Test fun aBuildsRecap() {
        val e = Events()
        val events = listOf(e.user("Build the footer"), e.say(RECAP))
        showBuild(build.copy(state = "done"), works.copy(running = false), events)
        start("For you to decide")
        snap("build_recap")
    }
}

private const val WAIT_MS = 5_000L
private const val LARGE = 1.3f
private const val HALF = 0.5f

private val FLOW = """{"lanes":[{"title":"","merged":2,"tasks":[
    {"n":1,"text":"Add the footer","state":"merged","commits":[
        {"hash":"1a2b3c4","subject":"Add a footer to the layout"},{"hash":"5d6e7f8","subject":"Test the footer"}]},
    {"n":2,"text":"Measure the page load","state":"merged","noCommit":"It only measures."},
    {"n":3,"text":"Show the version","state":"working","agent":"Main agent","step":"test"},
    {"n":4,"text":"Link the licence","state":"waiting"}]}],
    "merged":2,"total":4,"agents":1,"testing":["Show the version"],"next":[]}
""".trimIndent()

// As shared/build/recap.ts writes it.
private val RECAP = """
    Every page has a footer now, with the version and a link to the licence.

    **3 of 4 done, 1 skipped, checks passed**

    **Done**
    - Add the footer · `1a2b3c4`, `5d6e7f8`
    - Measure the page load · no commit: It only measures.
    - Show the version · `9a8b7c6`

    **Skipped**
    - Link the licence: there is no licence file

    **Not answered**
    - None

    **Check**
    - `npm test` passed

    **Open findings**
    - Minor: src/footer.ts:12 the version is empty in a debug build

    **Uncommitted files**
    - None

    **Time**
    - 1 h 12 min, 01:10 to 02:22

    **For you to decide**
    - Whether to push
""".trimIndent()
