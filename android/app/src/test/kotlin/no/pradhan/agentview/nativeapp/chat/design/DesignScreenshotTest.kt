package no.pradhan.agentview.nativeapp.chat.design

import android.graphics.BitmapFactory
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.codex.autopilot.CHOOSE_PATH
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_BUILT
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_DESIGN
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.BuiltScreen
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.DesignDifference
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.DesignPicture
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.RunDesign
import no.pradhan.agentview.nativeapp.net.ScreenVersion
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.VersionNotes
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.net.URI
import java.util.concurrent.ConcurrentHashMap

private const val PICTURES = "../../scripts/stub/fixtures/design"
private const val PAGE = "page"
private const val WAIT_MS = 5000L
private const val DESIGN = "/api/build/design"
private val STATES = listOf("filled", "empty", "loading", "failed")

private fun picture(name: String) = File("$PICTURES/$name").readBytes()

// The design step on the phone; images in src/test/screenshots. A web view draws nothing in these tests, so the stub's
// picture of the same screen stands in for the page, under the app's own pins.
@OptIn(ExperimentalRoborazziApi::class, ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class DesignScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val answers = ConcurrentHashMap(mapOf(DESIGN to "null"))
    private val fx = ChatFixture(answers, readOnly = false, files = ::file)
    private var theme by mutableStateOf("light")

    // A version is HTML the frame below does not read; the built pictures are the stub's.
    private fun file(uri: URI): ByteArray? {
        if (uri.path != "$DESIGN/file") return null
        val name = uri.query.split('&').first { it.startsWith("name=") }.substringAfter('=')
        return if (name.endsWith(".png")) picture(name) else "<p>$name</p>".toByteArray()
    }

    @Before fun still() {
        Settings.Global.putFloat(
            RuntimeEnvironment.getApplication().contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            0f
        )
    }

    @After fun close() = fx.close()

    private fun version(n: Int, problem: String? = null) =
        DesignVersion(n, n.toDouble(), "", STATES, "memory.v$n.html", problem)

    private val pinned = listOf(
        DesignNote("filled", 52.3, 15.1, "Find a memory", "Show who added a memory, and filter on it"),
        DesignNote("filled", 80.0, 22.9, "Forget", "Too many buttons"),
        DesignNote("empty", 52.3, 28.6, "Add memory", "One button is enough here")
    )
    private val phone = DesignScreen(
        "memory-phone",
        "Memory on the phone",
        "phone",
        "new",
        designed = true,
        versions = listOf(version(1), version(2), version(3)),
        notes = listOf(VersionNotes(3, pinned))
    )
    private val memory = DesignScreen(
        "memory",
        "Memory",
        "desktop",
        "new",
        designed = true,
        versions = listOf(version(1), version(2)),
        approved = 2
    )
    private val sidebar = DesignScreen("sidebar", "Sidebar", "desktop", "small")
    private val design = BuildDesign(
        "r1",
        "memory-page",
        "Memory page",
        1.0,
        "design",
        "design",
        "2 new screens",
        listOf(phone, memory, sidebar),
        ScreenVersion("memory-phone", 3)
    )
    private val waiting = ChatRun(
        "r1",
        kind = "build",
        chatId = CHAT,
        state = "paused",
        why = LOOK_AT_DESIGN,
        phase = "design",
        design = RunDesign("memory-page", "design", 1.0)
    )

    private fun open(d: BuildDesign, run: ChatRun, until: String) {
        answers[DESIGN] = protocolJson.encodeToString(BuildDesign.serializer(), d)
        fx.show(emptyList())
        fx.hub.store.handle(ServerMessage.Runs(listOf(run)))
        fx.hub.theme.value = theme
        rule.setContent {
            AgentViewTheme(theme) { Surface { DesignPage(fx.hub, CHAT, {}, PictureFrame) } }
        }
        rule.waitUntilAtLeastOneExists(hasText(until, substring = true), WAIT_MS)
    }

    private fun snap(name: String, ready: () -> Unit = {}) {
        for (next in listOf("light", "dark")) {
            theme = next
            fx.hub.theme.value = next
            rule.waitForIdle()
            ready()
            captureScreenRoboImage("src/test/screenshots/design_${name}_$next.png")
        }
    }

    private fun page() = rule.waitUntilAtLeastOneExists(hasTestTag(PAGE), WAIT_MS)

    @Test fun theChoiceNamesItsReason() {
        val run = waiting.copy(why = CHOOSE_PATH, phase = "spec")
        open(design.copy(step = "choose", shown = null), run, "Picked: 2 new screens")
        snap("choice")
        rule.onNodeWithText("Change").performClick()
        rule.onNodeWithText("Picture at the end").performClick()
        rule.onNodeWithText("Write the spec").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals("""{"op":"path","path":"picture"}""", fx.sent.single())
    }

    @Test fun aVersionWithItsPins() {
        open(design, waiting, "Approve Memory on the phone")
        page()
        snap("version")
        rule.onNodeWithText("Approve Memory on the phone").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals("""{"op":"approve","screen":"memory-phone","version":3}""", fx.sent.single())
    }

    @Test fun aTapPinsANote() {
        open(design.copy(screens = listOf(phone.copy(notes = emptyList()), memory)), waiting, "Approve")
        page()
        rule.onNodeWithTag(PAGE).performTouchInput { click(Offset(width / 2f, height / 4f)) }
        rule.waitUntilAtLeastOneExists(hasText("Note 1"), WAIT_MS)
        rule.onNodeWithText("What should change here?").performTextInput("Larger")
        snap("note")
        rule.onNodeWithText("Pin note").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        // A quarter down the frame, on a page that is taller than it.
        val note = """{"state":"filled","x":50.0,"y":16.9,"under":"","text":"Larger"}"""
        assertEquals("""{"op":"notes","screen":"memory-phone","version":3,"notes":[$note]}""", fx.sent.single())
        rule.onNodeWithContentDescription("Note 1: Larger").assertExists()
    }

    @Test fun theBoxAsksForTheNextVersion() {
        open(design.copy(screens = listOf(phone.copy(notes = emptyList()))), waiting, "Approve")
        rule.onNodeWithText("Say what to change").performTextInput("Iterate")
        rule.onNodeWithContentDescription("Send").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        val want = """{"op":"send","screen":"memory-phone","version":3,"text":"Iterate","notes":[]}"""
        assertEquals(want, fx.sent.single())
    }

    @Test fun aVersionIsDrawn() {
        val d = design.copy(drawing = listOf(ScreenVersion("memory-phone", 4)))
        open(d, waiting.copy(state = "running", why = ""), "Drawing version 4")
        snap("drawing")
    }

    @Test fun aFailedTurnIsTriedAgain() {
        val d = design.copy(drawing = listOf(ScreenVersion("memory-phone", 4)))
        open(d, waiting.copy(why = "The last turn failed"), "Version 4 is not finished")
        snap("failed")
    }

    @Test fun aVersionThatIsGoneOffersTheOthers() {
        val versions = listOf(version(1), version(2), version(3, "The file of this version is gone"))
        open(design.copy(screens = listOf(phone.copy(versions = versions))), waiting, "Show version 2")
        snap("gone")
    }

    private val built = BuiltScreen(
        listOf("light", "dark").map { DesignPicture("filled", it, "memory.filled.$it.png") },
        listOf(
            DesignDifference("filled", 50.0, 12.7, "The filter sits too close to the title and the list."),
            DesignDifference("filled", 80.0, 6.0, "The button says New memory, and the design says Add memory.")
        )
    )
    private val looks = waiting.copy(why = LOOK_AT_BUILT, phase = "compare")

    private fun compared(screen: DesignScreen) = design.copy(
        step = "compare",
        shown = null,
        screens = listOf(screen.copy(waits = true), phone.copy(notes = emptyList(), approved = 3, accepted = true))
    )

    @Test fun theBuiltScreenIsUnderItsDesign() {
        open(compared(memory.copy(built = built)), looks, "Looks right")
        page()
        rule.waitUntilAtLeastOneExists(builtPicture(), WAIT_MS)
        snap("compare") { rule.waitUntilAtLeastOneExists(builtPicture(), WAIT_MS) }
        rule.onNodeWithText("Send back").performClick()
        rule.waitUntilAtLeastOneExists(hasText("The numbered differences go along"), WAIT_MS)
    }

    private fun builtPicture() = hasContentDescription("Memory, built")

    @Test fun aMissingPictureShowsItsReason() {
        val problem = "The page needs the hub, which does not answer on its test port"
        open(compared(memory.copy(built = BuiltScreen(problem = problem))), looks, problem)
        page()
        snap("compare_missing")
        rule.onNodeWithText("Looks right").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals("""{"op":"accept","screen":"memory"}""", fx.sent.single())
    }
}

// The stub's picture of the screen and state, as wide as the frame.
private object PictureFrame : DesignFrame {
    @Composable
    override fun Show(doc: DesignDoc, look: FrameLook, onSpot: ((Spot) -> Unit)?, modifier: Modifier) {
        val screen = if (doc.width == PHONE_WIDE) "memory-phone" else "memory"
        val name = "$screen.${doc.state}.${if (doc.dark) "dark" else "light"}.png"
        val bitmap = remember(name) { picture(name).let { BitmapFactory.decodeByteArray(it, 0, it.size) } }
        Image(
            bitmap.asImageBitmap(),
            null,
            Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true)
                .aspectRatio(bitmap.width.toFloat() / bitmap.height).testTag(PAGE)
                .onSizeChanged { look.box = FrameBox(width = it.width.toFloat(), height = it.height.toFloat()) }
                .pointerInput(onSpot) {
                    detectTapGestures { at -> spotAt(look.box, at.x, at.y, REACH)?.let { onSpot?.invoke(it) } }
                }
        )
    }
}

private const val REACH = 24f
