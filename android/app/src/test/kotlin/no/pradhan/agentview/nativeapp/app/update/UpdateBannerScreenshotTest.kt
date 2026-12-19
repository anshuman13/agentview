package no.pradhan.agentview.nativeapp.app.update

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// The update banner in its ready, downloading and failed states; images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class UpdateBannerScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun banner() {
        var theme by mutableStateOf("light")
        rule.setContent {
            AgentViewTheme(theme) {
                Column(
                    Modifier.fillMaxSize().background(av.bg),
                    verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
                ) {
                    UpdateBanner(UpdateState.Confirm("0.4 (5040)"), {})
                    UpdateBanner(UpdateState.Downloading(42), {})
                    UpdateBanner(UpdateState.Failed("the Mac said 404"), {})
                }
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/update_banner_$t.png")
        }
    }
}
