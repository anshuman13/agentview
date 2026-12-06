package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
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

// Toast cards, a Popover and the Dialog with ConfirmDialog's actions; images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class OverlaysScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun overlays() {
        var theme by mutableStateOf("light")
        rule.setContent {
            AgentViewTheme(theme) {
                Stack(Modifier.fillMaxSize().background(av.bg).padding(Tokens.listPad), gap = Gap.S6) {
                    ToastCard("Task done", "Undo")
                    ToastCard("Copied")
                    Box {
                        Button("Filters", {})
                        Popover(true, {}) {
                            Text("Show", role = TextRole.Label)
                            Checkbox(true, {}, "Done tasks")
                        }
                    }
                }
                Dialog("Delete this list?", {
                }, detail = "Its 4 tasks move to Inbox", icon = "warning", tone = DialogTone.Warn, actions = {
                    Button("Cancel", {}, variant = ButtonVariant.Plain)
                    Button("Delete", {}, variant = ButtonVariant.Danger)
                })
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/overlays_$t.png")
        }
    }
}
