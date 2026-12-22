package no.pradhan.agentview.nativeapp.app

import android.Manifest
import android.app.Application
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.app.hub.setQuietHours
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
private const val PRICE = """"billing":"paid","tools":true,"context":1000000,
"pricing":{"prompt":"0.000004","completion":"0.00002"}"""
private const val CATALOG = """{"fetchedAt":1,"stale":false,"models":[
{"id":"anthropic/claude-opus-5.6",$PRICE},{"id":"openai/gpt-6",$PRICE},{"id":"google/gemini-3.5-pro",$PRICE},
{"id":"anthropic/claude-sonnet-5.6",$PRICE},{"id":"mistralai/devstral-3",$PRICE},
{"id":"anthropic/claude-opus-5.6:batch",$PRICE},
{"id":"qwen/qwen4-coder:free","billing":"free","tools":true,"context":262144,"pricing":{}}]}"""
private const val NO_KEY = """{"hasKey":false,"favorites":[],"selection":null,"catalog":$CATALOG}"""
private const val WITH_KEY = """{"hasKey":true,"favorites":["mistralai/devstral-3","qwen/qwen4-coder:free"],
"selection":{"id":"anthropic/claude-sonnet-5.6","billing":"paid"},"catalog":$CATALOG}"""
private const val MACS = """{"hostname":"Studio","urls":[],"running":2,"macs":[
{"name":"Mini","url":"http://mini.example.com:7777","running":0}]}"""
private const val KNOWN_MACS = """[{"name":"Laptop","url":"http://laptop.example.com:7777"}]"""
private const val ROUTER = "/api/openrouter/native"
private const val KEY = "sk-or-test-0001"
private const val CODE = "code-test-0002"
private const val LARGE = 1.3f

// Settings and its pages: Accounts, a sign-in, OpenRouter with and without a key, and Mac. The goldens are in
// src/test/screenshots; docs/macs.md says how to record them. The last tests check that a key and a code stay out of
// what Android saves.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class SettingsScreenshotTest {
    @get:Rule val rule = createComposeRule()
    private val app: Application = RuntimeEnvironment.getApplication()
    private val saved = SaveableStateRegistry(null) { true }
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private var focus: FocusManager? = null
    private var fixture: ChatFixture? = null

    @Before fun setUp() {
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        // The real version would change the picture with every release.
        shadowOf(app.packageManager).getInternalMutablePackageInfo(app.packageName).versionName = "1.2.3"
    }

    @After fun close() {
        fixture?.close()
    }

    @Test fun settings() {
        val fx = open()
        fx.hub.setQuietHours("22:00-07:00")
        waitFor("3 signed in")
        snap("settings")
        shoot("settings_large_dark", "dark", LARGE)
    }

    @Test fun accounts() {
        open("accounts")
        waitFor("69% of the week")
        snap("accounts")
        rule.onNodeWithText("Work").performClick()
        // The organisation is only behind the tap, because the emails differ.
        waitFor("Example Ltd")
    }

    @Test fun signIn() {
        open("accounts")
        waitFor("Sign in")
        rule.onNodeWithText("Sign in").performClick()
        waitFor("Paste code")
        rule.onNodeWithText("Sign in to Enterprise").assertExists()
        rule.onNode(hasSetTextAction()).assertIsFocused()
        // The blinking caret would differ from run to run.
        rule.runOnIdle { focus?.clearFocus() }
        snap("sign_in")
    }

    @Test fun openRouterWithoutAKey() {
        open("openrouter", NO_KEY)
        waitFor("OpenRouter key")
        rule.onNodeWithText("Popular").assertDoesNotExist()
        snap("openrouter_add_key")
    }

    @Test fun openRouterAsksBeforeAPaidModel() {
        open("openrouter", WITH_KEY)
        waitFor("Claude Opus 5.6")
        snap("openrouter")
        rule.onNodeWithText("Claude Opus 5.6").performClick()
        waitFor("Use Claude Opus 5.6?")
        snap("openrouter_paid")
    }

    @Test fun macs() {
        app.getSharedPreferences("agentview", 0).edit().putString("macs", KNOWN_MACS).commit()
        val fx = fixture()
        show { OriginScreen(fx.hub) {} }
        waitFor("Offline")
        snap("macs")
    }

    @Test fun theKeyIsNeverSaved() {
        open("accounts/openrouter", NO_KEY)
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

    private fun fixture(router: String = WITH_KEY) = ChatFixture(
        mapOf(
            "/api/setup/accounts" to ACCOUNTS,
            "/api/usage" to USAGE,
            "/api/signin" to SIGN_IN,
            "/api/signin/code" to SIGN_IN,
            "/api/connect" to MACS,
            ROUTER to router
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

    private fun open(page: String? = null, router: String = WITH_KEY): ChatFixture {
        val fx = fixture(router)
        fx.hub.shell.settingsGroup.value = page
        show { SettingsScreen(fx.hub, {}, {}) }
        return fx
    }

    private fun show(content: @Composable () -> Unit) = rule.setContent {
        AgentViewTheme(theme) {
            CompositionLocalProvider(
                LocalDensity provides Density(LocalDensity.current.density, scale),
                LocalSaveableStateRegistry provides saved
            ) {
                focus = LocalFocusManager.current
                Column(Modifier.fillMaxSize().background(av.bg)) { content() }
            }
        }
    }

    private fun waitFor(text: String) = rule.waitUntilAtLeastOneExists(hasText(text), WAIT_MS)

    private fun snap(name: String) {
        for (t in listOf("light", "dark")) shoot("${name}_$t", t, 1f)
    }

    private fun shoot(name: String, t: String, size: Float) {
        theme = t
        scale = size
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/$name.png")
    }

    private companion object {
        const val WAIT_MS = 5_000L
    }
}
