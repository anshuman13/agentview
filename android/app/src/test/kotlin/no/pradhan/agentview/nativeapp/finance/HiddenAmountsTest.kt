package no.pradhan.agentview.nativeapp.finance

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.TimeZone

private const val WAIT_MS = 10_000L

// Finance on a stand-in server never shows or reads out an amount once amounts are hidden.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class HiddenAmountsTest {
    @get:Rule val rule = createComposeRule()

    private val zone = TimeZone.getDefault()
    private lateinit var fixture: ChatFixture

    private val app = object : LifecycleOwner {
        override val lifecycle = LifecycleRegistry(this).apply { currentState = Lifecycle.State.RESUMED }
    }

    // A new page for each state, so it asks the server again.
    private var shown by mutableStateOf("")

    @Before fun open() {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        fixture = ChatFixture(FinanceFixture.answers)
        rule.setContent {
            CompositionLocalProvider(LocalLifecycleOwner provides app) {
                AgentViewTheme("light") {
                    key(shown) { if (shown.isNotEmpty()) FinanceScreen(fixture.hub, {}, FinanceFixture.now) }
                }
            }
        }
    }

    @After fun close() {
        fixture.close()
        TimeZone.setDefault(zone)
    }

    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), WAIT_MS)

    // Opens a page and waits for text that is there once its data is.
    private fun page(tab: String, text: String) {
        shown = tab
        rule.waitForIdle()
        fixture.hub.portfolio.set(true)
        fixture.hub.financeLink.value = DeepLink(page = "finance", financeView = tab)
        rule.waitForIdle()
        await(text)
    }

    // Everything the page shows or reads out.
    private fun words(): List<String> =
        rule.onAllNodes(SemanticsMatcher("any") { true }, useUnmergedTree = true).fetchSemanticsNodes().flatMap { n ->
            n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
                n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() +
                listOfNotNull(n.config.getOrNull(SemanticsProperties.StateDescription))
        }

    @Test fun nothingSaysAnAmountOnceHidden() {
        val amount = Regex("""\d\D?\d""")
        for (tab in listOf(OVERVIEW, PORTFOLIO)) {
            page(tab, "since 2 Dec")
            assertTrue(words().any(amount::containsMatchIn))
            fixture.hub.portfolio.set(false)
            await("Show")
            rule.waitForIdle()
            assertEquals(emptyList<String>(), words().filter(amount::containsMatchIn))
        }
    }

    @Test fun amountsAreHiddenAgainAfterLeaving() {
        page(OVERVIEW, "since 2 Dec")
        shown = ""
        rule.waitForIdle()
        assertFalse(fixture.hub.portfolio.shown.value)

        page(OVERVIEW, "since 2 Dec")
        rule.runOnUiThread { app.lifecycle.currentState = Lifecycle.State.CREATED }
        rule.waitForIdle()
        assertFalse(fixture.hub.portfolio.shown.value)
    }
}
