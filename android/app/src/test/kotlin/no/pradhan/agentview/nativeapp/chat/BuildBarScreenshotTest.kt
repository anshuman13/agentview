package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.chat.build.BuildBarRows
import no.pradhan.agentview.nativeapp.chat.build.BuildCardResume
import no.pradhan.agentview.nativeapp.chat.build.BuildRow
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// The build bar: one wrapped row per build, Build all on the waiting one, Show all past three; images in
// src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class BuildBarScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private val rows = listOf(
        BuildRow(
            "s7",
            "c7",
            "Polish the sidebar build rows so a long title, its task and its round all wrap",
            "Waiting for approval",
            true,
            "5 tasks",
            "/w/app/.agentview/specs/sidebar-build-rows.md",
            BuildCardResume("c7", "r7", "Build all"),
        ),
        BuildRow("s2", "c2", "e2e suite", "Running", false, "Task 3 of 5 · progress Added the toggle"),
        BuildRow("s3", null, "login", "Needs you", true, "Task 2 of 3 · blocked The emulator is offline"),
        BuildRow("s4", null, "usage strip", "Paused", false, "Task 1 of 2"),
    )

    @Test fun buildBar() {
        var theme by mutableStateOf("light")
        val sent = mutableListOf<String>()
        rule.setContent {
            AgentViewTheme(theme) {
                Column(Modifier.fillMaxSize().background(av.bg)) {
                    BuildBarRows(rows, {}, { sent += it.run }, {})
                    Text("Transcript starts here", color = av.fg)
                }
            }
        }
        rule.onNodeWithText("usage strip", substring = true).assertDoesNotExist()
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/build_bar_$t.png")
        }
        rule.onNodeWithText("Show all 4").performScrollTo().performClick()
        rule.onNodeWithText("usage strip", substring = true).performScrollTo().assertExists()
        rule.onNodeWithText("Show less").assertExists()
        captureScreenRoboImage("src/test/screenshots/build_bar_all_dark.png")
        rule.onNodeWithText("Build all").performScrollTo().performClick()
        assertEquals(listOf("r7"), sent)
        rule.onNodeWithText("Build all").assertDoesNotExist()
    }
}
