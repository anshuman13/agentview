package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.app.SettingsScreen
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val ACCOUNTS = """{"mac":"Studio","accounts":[
{"id":"claude:main","slot":"Personal","state":"in","email":"sam@example.com","org":"Sam","same":"Same account as Work"},
{"id":"claude:alt","slot":"Work","state":"in","email":"sam@example.com","org":"Sam","same":"Same account as Personal"},
{"id":"claude:alt2","slot":"Enterprise","state":"none"}]}"""
private const val WAITING =
    """{"id":"claude:alt2","slot":"Enterprise","state":"waiting","paste":true,"url":"https://example.com/sign-in"}"""

// Settings > Models as the setup row opens it: two slots with one account, and an open sign-in.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class AccountsScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(mapOf("/api/setup/accounts" to ACCOUNTS, "/api/signin" to WAITING), readOnly = false)
    private var theme by mutableStateOf("light")

    @After fun close() = fx.close()

    private fun snap(name: String) {
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/accounts_${name}_$t.png")
        }
    }

    @Test fun accounts() {
        val hub = fx.hub
        hub.providers.value = listOf(ProviderOption("claude", "Claude"), ProviderOption("codex", "Codex"))
        hub.shell.settingsGroup.value = "Models"
        rule.setContent {
            AgentViewTheme(theme) {
                Box(Modifier.fillMaxSize().background(av.bg)) { SettingsScreen(hub, {}, {}) }
            }
        }
        rule.waitUntilAtLeastOneExists(hasText("Claude accounts on Studio"))
        snap("same")
        rule.onNodeWithText("Sign in").performClick()
        rule.waitUntilAtLeastOneExists(hasText(whereToOpen("Enterprise")))
        // The page waits for the user to pick the browser.
        assertEquals(Step.Paste("https://example.com/sign-in", "Enterprise"), hub.setup.signing?.step)
        snap("sign_in")
    }
}
