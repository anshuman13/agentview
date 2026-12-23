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
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveNow
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.QueueHeld
import no.pradhan.agentview.nativeapp.net.Round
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
import java.util.concurrent.ConcurrentHashMap

// A chat with waiting messages, with a request, and as a build; images in src/test/screenshots.
@OptIn(ExperimentalRoborazziApi::class, ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ChatStatesScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val answers = ConcurrentHashMap(mapOf(BUILD_FLOW to FLOW, "/api/chat/subchats" to "[]"))
    private val fx = ChatFixture(answers, readOnly = false)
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

    @Test fun aRequestNamesEveryFile() {
        val edits = JsonArray(
            listOf(
                JsonObject(fileEdit("src/login.ts", "ttl", "maxAge") + ("replace_all" to JsonPrimitive(true))),
                fileEdit("src/config.ts", "", "export const HOUR = 3_600;", "add"),
                fileEdit("src/legacy/cookies.ts", "export const cookie = 'session';", "", "delete")
            )
        )
        val input = JsonObject(mapOf("file_path" to JsonPrimitive("src/login.ts"), "edits" to edits))
        val ask = Pending.Permission("p", "MultiEdit", "Edit 3 files", "", input, true, false)
        fx.show(waiting(), works.copy(pending = 1), pending = listOf(ask))
        start("Deleted")
        snap("request_files")
    }

    private fun fileEdit(path: String, old: String, new: String, kind: String? = null) = JsonObject(
        listOfNotNull("file_path" to path, "old_string" to old, "new_string" to new, kind?.let { "kind" to it })
            .associate { (k, v) -> k to JsonPrimitive(v) }
    )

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

    private fun showBuild(
        run: ChatRun,
        live: LiveChat,
        events: List<ChatEvent> = waiting(),
        pending: List<Pending> = emptyList()
    ) {
        fx.hub.store.handle(ServerMessage.Runs(listOf(run)))
        fx.show(events, live, pending = pending)
    }

    private fun showTasks(run: ChatRun, live: LiveChat = works, pending: List<Pending> = emptyList()) {
        fx.hub.buildTasks.value = CHAT
        showBuild(run, live, pending = pending)
    }

    private val hoursAgo get() = System.currentTimeMillis() - BUILD_MS

    // The helpers that work, as the server lists them.
    private val helped get() = works.copy(
        agentList = listOf(
            LiveAgent("a1", "Task 5: Memory page", startedAt = System.currentTimeMillis() - HELPER_MS)
        ),
        now = LiveNow("Running the tests")
    )

    @Test fun aBuildsActiveTasksAreOnTop() {
        val rounds = listOf(Round(2, System.currentTimeMillis() - TASK_MS))
        showTasks(build.copy(startedAt = hoursAgo, rounds = rounds), helped)
        start("waiting to merge")
        snap("build_tasks")
        rule.onNodeWithText("Next", substring = true).performClick()
        rule.waitUntilAtLeastOneExists(hasText("After the others"), WAIT_MS)
        snap("build_next")
    }

    @Test fun aBuildsDoneTasksOpenTheirCommits() {
        answers[BUILD_FLOW] = ENDED
        val end = System.currentTimeMillis()
        val why = "2 of 2 done, checks passed"
        showTasks(
            build.copy(state = "done", why = why, startedAt = end - BUILD_MS, endedAt = end),
            works.copy(running = false)
        )
        start("2 commits")
        rule.onNodeWithText("2 commits").performClick()
        rule.waitUntilAtLeastOneExists(hasText("Test the footer", substring = true), WAIT_MS)
        snap("build_commits")
    }

    @Test fun aBuildThatNeedsYouAnswersInItsTask() {
        val input = JsonObject(mapOf("command" to JsonPrimitive("bun install")))
        val ask = Pending.Permission("p", "Bash", "Install the packages", "", input, true, false)
        answers[BUILD_FLOW] = NEEDS
        showTasks(build.copy(startedAt = hoursAgo), works.copy(pending = 1), listOf(ask))
        start("Needs you")
        snap("build_needs")
    }

    @Test fun aPausedBuildSaysWhenItGoesOn() {
        answers[BUILD_FLOW] = PAUSED
        val why = "Waiting for the 5-hour reset at 18:02"
        val live = works.copy(running = false, run = LiveRun("r", "build", "paused", why))
        showTasks(build.copy(state = "paused", why = why, startedAt = hoursAgo), live)
        start("continues at")
        snap("build_paused")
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

private const val BUILD_FLOW = "/api/chat/build-flow"

// Half a minute into the minute, so the text is the same on a slow run.
private const val BUILD_MS = (124 * 60 + 30) * 1000L
private const val HELPER_MS = (18 * 60 + 30) * 1000L
private const val TASK_MS = (6 * 60 + 30) * 1000L

private const val DONE = """{"n":1,"text":"Add the footer","state":"merged","commits":[
        {"hash":"1a2b3c4","subject":"Add a footer to the layout"},{"hash":"5d6e7f8","subject":"Test the footer"}]},
    {"n":2,"text":"Measure the page load","state":"merged","noCommit":"It only measures."}"""

private val FLOW = """{"lanes":[
    {"title":"Pages","merged":2,"tasks":[$DONE,
        {"n":3,"text":"Show the version, the date of the build and a link to the notes of that release in the footer",
            "state":"working","agent":"Main agent","step":"test","loop":"Round 2 of 3: 2 of 9 checks failed"},
        {"n":4,"text":"Link the licence","state":"waiting"}]},
    {"title":"Phone","merged":0,"tasks":[
        {"n":5,"text":"Memory page","state":"working","agent":"Helper 1","agentId":"a1"},
        {"n":6,"text":"Setup rows","state":"started","step":"build"},
        {"n":7,"text":"Seen from the server","state":"waiting"}]},
    {"title":"Last, alone","merged":0,"alone":true,"tasks":[{"n":8,"text":"Measure again","state":"waiting"}]}],
    "merged":2,"total":8,"agents":2}"""

private val ENDED = """{"lanes":[{"title":"","merged":2,"tasks":[$DONE]}],"merged":2,"total":2,"agents":0}"""

private val NEEDS = """{"lanes":[{"title":"","merged":2,"tasks":[$DONE,
    {"n":3,"text":"Show the version","state":"blocked","needs":true,"why":"Waits for your answer"},
    {"n":4,"text":"Link the licence","state":"waiting"}]}],"merged":2,"total":4,"agents":0}"""

private val PAUSED = """{"lanes":[{"title":"","merged":2,"tasks":[$DONE,
    {"n":3,"text":"Show the version","state":"started","step":"build"},
    {"n":4,"text":"Link the licence","state":"blocked","why":"there is no licence file"},
    {"n":5,"text":"Print view","state":"waiting"}]}],"merged":2,"total":5,"agents":0}"""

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
