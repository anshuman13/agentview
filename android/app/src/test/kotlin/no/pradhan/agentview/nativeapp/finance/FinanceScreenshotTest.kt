package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.After
import org.junit.Assert.assertEquals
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

// Finance on a stand-in server: Overview with amounts, hidden, on its first day and after a failed sync, and Markets.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class FinanceScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private val answers = FinanceFixture.answers.toMutableMap()
    private val zone = TimeZone.getDefault()
    private lateinit var fixture: ChatFixture
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)

    // A new page for each state, so it asks the server again.
    private var shot by mutableStateOf("")

    @Before fun open() {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        fixture = ChatFixture(answers)
        fixture.hub.portfolio.set(true)
        rule.setContent {
            AgentViewTheme(theme) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    Box(Modifier.fillMaxSize().background(av.bg)) {
                        key(shot) { if (shot.isNotEmpty()) FinanceScreen(fixture.hub, {}, FinanceFixture.now) }
                    }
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
    private fun page(name: String, text: String, tab: String = OVERVIEW) {
        shot = name
        rule.waitForIdle()
        fixture.hub.financeLink.value = DeepLink(page = "finance", financeView = tab)
        rule.waitForIdle()
        await(text)
    }

    private fun shoot(suffix: String, t: String) {
        theme = t
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/${shot}_$suffix.png")
    }

    private fun both() = listOf("light", "dark").forEach { shoot(it, it) }

    @Test fun overview() {
        page("finance_overview", "since 2 Dec")
        both()
        scale = 1.3f
        shoot("large_dark", "dark")
        scale = 1f
        answers += FinanceFixture.firstDay
        page("finance_first_day", "The line starts tomorrow")
        both()
        answers += FinanceFixture.failedSync
        page("finance_failed_sync", "Sync failed")
        both()
        fixture.hub.portfolio.set(false)
        page("finance_hidden", "Left over")
        both()
    }

    @Config(qualifiers = "w393dp-h1100dp-hdpi")
    @Test
    fun markets() {
        page("finance_markets", "Indexes", MARKETS)
        await("Watchlist")
        both()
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
            fixture.hub.portfolio.set(true)
            page(tab, "since 2 Dec", tab)
            assertTrue(words().any(amount::containsMatchIn))
            fixture.hub.portfolio.set(false)
            await("Show")
            rule.waitForIdle()
            assertEquals(emptyList<String>(), words().filter(amount::containsMatchIn))
        }
    }
}
