package no.pradhan.agentview.nativeapp.ui

import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val ASKS = listOf("Can the rollout start on a Monday, or later?", "Book a room")
private val TASKS = listOf("Order badges for the new shops", "Buy milk", "Call", "Plan")

// The shared parts of every page: header, rows with their rings and times, groups, buttons and the two empty states.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class PartsScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private var page by mutableStateOf("rows")

    @Test fun parts() {
        Settings.Global.putFloat(
            RuntimeEnvironment.getApplication().contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            0f
        )
        rule.setContent {
            AgentViewTheme(theme) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    Column(Modifier.fillMaxSize().background(av.bg)) {
                        PageHeader("Tasks", onMenu = {}) { IconBtn("search", "Search", {}) }
                        when (page) {
                            "rows" -> Rows()
                            "empty" -> EmptyState("No tasks", small = false, action = { Button("Add a task", {}) })
                            else -> FailedState("Could not load the tasks", {}, details = "HTTP 502")
                        }
                    }
                }
            }
        }
        for (p in listOf("rows", "empty", "failed")) for (t in listOf("light", "dark")) shoot(p, t, "${p}_$t")
        scale = 1.3f
        shoot("rows", "dark", "rows_large_dark")
        rule.onNodeWithText("Order badges for the new shops").assertHasClickAction()
    }

    private fun shoot(p: String, t: String, name: String) {
        page = p
        theme = t
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/parts_$name.png")
    }

    @Composable
    private fun Rows() {
        val c = av
        LazyColumn {
            itemGroup("From people", ASKS, { it }, false, {}) {
                ItemRow(it, {}, RowLead.Ring(RingState.NeedsYou), line = "Ada · reply is drafted", time = "2h")
            }
            itemGroup("Tasks", TASKS, { it }, false, {}) {
                val late = stateLine("6 days late", c.err, "Personal")
                ItemRow(it, {}, RowLead.Ring(RingState.Task), line = late, onRing = {}, start = doneSwipe {})
            }
            itemGroup("Sessions", listOf(RingState.Working, RingState.Ready), { it }, false, {}) {
                ItemRow("Import the old notes", {}, RowLead.Ring(it), line = "Checking dates · notes", time = "18m")
            }
            itemGroup("Today", listOf("Team standup"), { it }, false, {}) {
                ItemRow(it, {}, RowLead.Time("09:15"), line = "Every weekday")
            }
            item {
                ButtonRow {
                    Button("Later", {}, Modifier.weight(1f))
                    Button("Delete", {}, Modifier.weight(1f), variant = ButtonVariant.Danger)
                    Button("Done", {}, Modifier.weight(1f), variant = ButtonVariant.Filled)
                }
            }
        }
    }
}
