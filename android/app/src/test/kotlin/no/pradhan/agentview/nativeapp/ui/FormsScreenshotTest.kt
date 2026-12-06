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

// TextField, Select, Checkbox, Switch and RadioGroup in every size and state; images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h1100dp-hdpi")
class FormsScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun formControls() {
        var theme by mutableStateOf("light")
        rule.setContent {
            AgentViewTheme(theme) {
                Stack(Modifier.fillMaxSize().background(av.bg).padding(Tokens.listPad), gap = Gap.S6) {
                    TextField(
                        "",
                        {},
                        placeholder = "Task title",
                        singleLine = true,
                        label = "Title",
                        size = FieldSize.Sm
                    )
                    TextField("Kari Nordmann", {}, singleLine = true, label = "Name", hint = "As on the invoice")
                    TextField(
                        "kari@",
                        {},
                        singleLine = true,
                        label = "Email",
                        error = "Add the part after @",
                        size = FieldSize.Lg
                    )
                    TextField("Locked", {}, singleLine = true, label = "Disabled", enabled = false)
                    Select(
                        "week",
                        listOf(SelectOption("day", "Every day"), SelectOption("week", "Every week")),
                        {},
                        label = "Repeat"
                    )
                    Inline(gap = Gap.S8) {
                        Checkbox(true, {}, "Notes", Modifier.weight(1f))
                        Checkbox(false, {}, "Done", Modifier.weight(1f), size = ChoiceSize.Sm)
                    }
                    Checkbox(false, {}, "I have read the terms", error = "Needed to continue")
                    Switch(true, {}, "Autopilot", hint = "Replies while you are away")
                    Switch(false, {}, "Quiet hours", size = ChoiceSize.Sm)
                    Switch(true, {}, "Backups", enabled = false)
                    RadioGroup(
                        "week",
                        listOf(
                            RadioOption("day", "Today"),
                            RadioOption("week", "This week", hint = "Monday to Sunday"),
                            RadioOption("all", "All", enabled = false)
                        ),
                        {},
                        label = "Show"
                    )
                }
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/forms_$t.png")
        }
    }
}
