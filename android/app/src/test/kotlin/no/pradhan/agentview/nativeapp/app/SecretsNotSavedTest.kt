package no.pradhan.agentview.nativeapp.app

import android.Manifest
import android.app.Application
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLog

private const val ACCOUNTS = """{"mac":"Studio","accounts":[
{"id":"claude:main","slot":"Personal","state":"in","email":"sam@example.com","org":"Sam"},
{"id":"claude:alt","slot":"Work","state":"in","email":"sam@work.example.com","org":"Example Ltd"},
{"id":"claude:alt2","slot":"Enterprise","state":"none"}]}"""
private const val USAGE = """{"accounts":[{"account":"main","latest":{"at":1,"week":{"pct":69}}},
{"account":"alt","latest":{"at":1,"week":{"pct":26}}},{"account":"codex","latest":{"at":1,"week":{"pct":12}}}]}"""
private const val SIGN_IN =
    """{"id":"claude:alt2","slot":"Enterprise","state":"waiting","paste":true,"url":"https://example.com/sign-in"}"""
private const val NO_KEY = """{"hasKey":false,"favorites":[],"selection":null,
"catalog":{"fetchedAt":1,"stale":false,"models":[]}}"""
private const val ROUTER = "/api/openrouter/native"
private const val KEY = "sk-or-test-0001"
private const val CODE = "code-test-0002"

// An OpenRouter key and a sign-in code stay out of what Android saves.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class SecretsNotSavedTest {
    @get:Rule val rule = createComposeRule()
    private val app: Application = RuntimeEnvironment.getApplication()
    private val saved = SaveableStateRegistry(null) { true }
    private var fixture: ChatFixture? = null

    @Before fun setUp() {
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
    }

    @After fun close() {
        fixture?.close()
    }

    @Test fun theKeyIsNeverSaved() {
        open("accounts/openrouter")
        waitFor("OpenRouter key")
        rule.onNode(hasSetTextAction()).performTextInput(KEY)
        rule.waitForIdle()
        assertNotKept(KEY)
        rule.onNodeWithText("Save").performClick()
        rule.waitForIdle()
        assertNotKept(KEY)
    }

    @Test fun theCodeIsNeverSaved() {
        open("accounts")
        waitFor("Sign in")
        rule.onNodeWithText("Sign in").performClick()
        waitFor("Paste code")
        rule.onNode(hasSetTextAction()).performTextInput(CODE)
        rule.waitForIdle()
        assertNotKept(CODE)
        rule.onNodeWithText("Send code").performClick()
        rule.waitForIdle()
        assertNotKept(CODE)
    }

    private fun assertNotKept(secret: String) {
        val state = rule.runOnIdle { saved.performSave().toString() }
        // The open page is saved, so the registry does hold what the page asks to keep.
        assertTrue(state, "accounts" in state)
        assertFalse(secret in state)
        val prefs = app.getSharedPreferences("agentview", 0).all.toString()
        assertFalse(secret in prefs)
        val logs = ShadowLog.getLogs().map { "${it.msg} ${it.throwable}" }
        assertEquals(emptyList<String>(), logs.filter { secret in it })
    }

    private fun fixture() = ChatFixture(
        mapOf(
            "/api/setup/accounts" to ACCOUNTS,
            "/api/usage" to USAGE,
            "/api/signin" to SIGN_IN,
            "/api/signin/code" to SIGN_IN,
            ROUTER to NO_KEY
        ),
        readOnly = false
    ).also {
        fixture = it
        it.hub.providers.value = listOf(
            ProviderOption("claude", "Claude"),
            ProviderOption("openrouter", "OpenRouter", enabled = false),
            ProviderOption("codex", "Codex")
        )
    }

    private fun open(page: String) {
        val fx = fixture()
        fx.hub.shell.settingsGroup.value = page
        show { SettingsScreen(fx.hub, {}, {}) }
    }

    private fun show(content: @Composable () -> Unit) = rule.setContent {
        AgentViewTheme("light") {
            CompositionLocalProvider(LocalSaveableStateRegistry provides saved) {
                Column(Modifier.fillMaxSize().background(av.bg)) { content() }
            }
        }
    }

    private fun waitFor(text: String) = rule.waitUntilAtLeastOneExists(hasText(text), WAIT_MS)

    private companion object {
        const val WAIT_MS = 5_000L
    }
}
