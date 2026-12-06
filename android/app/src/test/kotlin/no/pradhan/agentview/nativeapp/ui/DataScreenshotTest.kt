package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Tabs, a Table, Avatars, Progress bars and Spinners; images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class DataScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun data() {
        var theme by mutableStateOf("light")
        rule.setContent {
            AgentViewTheme(theme) {
                Stack(Modifier.fillMaxSize().background(av.bg).padding(vertical = Tokens.listPad), gap = Gap.S8) {
                    Tabs(
                        listOf(TabItem("open", "Open"), TabItem("done", "Done"), TabItem("snoozed", "Snoozed")),
                        "open",
                        {}
                    )
                    Stack(Modifier.padding(horizontal = Tokens.listPad), gap = Gap.S8) {
                        Table(
                            listOf(
                                TableColumn("Month", 2f),
                                TableColumn("Rent", align = ColumnAlign.End),
                                TableColumn("Food", align = ColumnAlign.End)
                            ),
                            listOf(listOf("October", "14 500", "5 210"), listOf("November", "14 500", "4 980")),
                        )
                        Inline(gap = Gap.S4) {
                            for (s in AvatarSize.entries) Avatar("Kari Nordmann", s)
                            Avatar("Ola Hansen")
                            Avatar("Ingrid Berg")
                        }
                        Progress(0.75f)
                        Progress(1f, small = true, tone = ProgressTone.Ok)
                        Inline(gap = Gap.S4) {
                            Spinner()
                            Spinner(small = true)
                        }
                    }
                }
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/data_$t.png")
        }
    }
}
