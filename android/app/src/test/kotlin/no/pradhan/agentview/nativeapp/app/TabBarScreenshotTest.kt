package no.pradhan.agentview.nativeapp.app

import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h120dp-hdpi")
class TabBarScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun threeTabs() {
        var theme by mutableStateOf("light")
        var textScale by mutableFloatStateOf(1f)
        val dests = listOf(
            Dest(Tab.Codex.label, icon(Tab.Codex), selected = true, badge = 0) {},
            Dest(Tab.Sessions.label, icon(Tab.Sessions), selected = false, badge = 2) {},
            Dest("More", "ellipsis", selected = false, badge = 0) {}
        )
        rule.setContent {
            val density = Density(LocalDensity.current.density, textScale)
            CompositionLocalProvider(LocalDensity provides density) {
                AgentViewTheme(theme) { Surface { TabBar(dests) } }
            }
        }
        fun shot(name: String) {
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/tab_bar_$name.png")
        }
        shot("light")
        theme = "dark"
        shot("dark")
        textScale = LARGE
        shot("large_dark")
    }

    private companion object {
        const val LARGE = 1.3f
    }
}
