package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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

// The gallery of StatTile, Meter, KeyValueList, TimelineRow and SettingsRow; images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class StatsScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun stats() {
        var theme by mutableStateOf("light")
        rule.setContent {
            AgentViewTheme(theme) {
                Column(Modifier.fillMaxSize().background(av.bg).padding(vertical = Tokens.listPad)) {
                    Column(
                        Modifier.padding(horizontal = Tokens.listPad),
                        verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
                    ) {
                        StatTile(
                            "Total value",
                            "128 400 kr",
                            change = statChange(128400.0, 120000.0),
                            note = "this year"
                        )
                        Meter("5-hour", 34.0, meta = "Resets 22:10")
                        Meter("Weekly", 92.0, meta = "Resets Thu 09:00", mark = 70.0)
                    }
                    SectionHeader("Fri 12 Jun")
                    TimelineRow("07:40", "Flight to Lisbon", meta = "Gate B4, seat 14C")
                    TimelineRow("19:00", "Dinner", last = true)
                    KeyValueList(
                        listOf(
                            KeyValueItem("Last price", "182.40"),
                            KeyValueItem("Day", "+1.2%", KeyValueTone.Gain)
                        )
                    )
                    SettingsRow("Appearance", value = "Dark", onClick = {})
                    SettingsRow("Show feature use", hint = "Counts stay on this phone", toggle = Toggle(true) {})
                }
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/stats_$t.png")
        }
    }
}
