package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Text, Heading and Link in every role and tone, and a page header, section header and row with long text that
// wraps; images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class LayoutScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @OptIn(ExperimentalLayoutApi::class)
    @Test
    fun layoutAndType() {
        var theme by mutableStateOf("light")
        rule.setContent {
            AgentViewTheme(theme) {
                Column(
                    Modifier.fillMaxSize().background(av.bg).padding(Tokens.listPad),
                    verticalArrangement = Arrangement.spacedBy(Tokens.sp12)
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                        Heading("Today", role = HeadingRole.LargeTitle)
                        Heading("Planning meeting")
                        Heading("Agenda", role = HeadingRole.Headline)
                        Heading("Tomorrow", role = HeadingRole.Section)
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                        TextRole.entries.forEach { Text("${it.name}: planning meeting at 10:00", role = it) }
                        Text("Room 4", tone = TextTone.Muted)
                        Text("Failed to send", tone = TextTone.Danger)
                        Text("Sent", tone = TextTone.Ok)
                        OneLine("Share the outline of the two planning sessions with the team before Friday")
                    }
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Heading("Tasks")
                        Link("Open the spec", onClick = {})
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
                    ) {
                        listOf(
                            "Today",
                            "Week",
                            "Month",
                            "All",
                            "Done",
                            "Later",
                            "Someday"
                        ).forEach { Text(it, role = TextRole.Label) }
                    }
                    Column {
                        PageHeader("Plan the release of the new sync engine for every account", onBack = {})
                        SectionHeader("Waiting on review from the design and the platform teams", count = "3")
                        ListRow(
                            "Read the whole spec of the running build without opening the file",
                            "agentview · task 3 of 9 · until 18:00",
                            leading = { AvIcon("file") },
                            trailing = { Text("2h", tone = TextTone.Muted) },
                            menu = { },
                            onClick = {}
                        )
                    }
                }
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/layout_type_$t.png")
        }
    }
}
