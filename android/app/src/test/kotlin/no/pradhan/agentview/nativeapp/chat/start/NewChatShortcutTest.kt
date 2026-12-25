package no.pradhan.agentview.nativeapp.chat.start

import android.app.Application
import android.content.Intent
import android.util.Xml
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.core.app.ActivityScenario
import no.pradhan.agentview.nativeapp.MainActivity
import no.pradhan.agentview.nativeapp.R
import no.pradhan.agentview.nativeapp.app.NEW_ROUTE
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.xmlpull.v1.XmlPullParser

private const val WAIT_MS = 15_000L

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class NewChatShortcutTest {
    @get:Rule val rule = createEmptyComposeRule()
    private val fx = ChatFixture(readOnly = false)
    private val app = RuntimeEnvironment.getApplication() as Application

    @After fun close() = fx.close()

    // The first shortcut on the app icon, as the launcher sends it.
    private fun shortcut(): Intent {
        val xml = app.resources.getXml(R.xml.shortcuts)
        while (xml.next() != XmlPullParser.START_TAG || xml.name != "intent") Unit
        return Intent.parseIntent(app.resources, xml, Xml.asAttributeSet(xml)).setClass(app, MainActivity::class.java)
    }

    @Test fun theAppIconOpensThePageAndStartsNothing() {
        ActivityScenario.launch<MainActivity>(shortcut()).use { activity ->
            rule.waitUntilAtLeastOneExists(hasSetTextAction() and isFocused(), WAIT_MS)
            activity.onActivity {
                val places = ViewModelProvider(it)[Hub::class].history.value.places
                assertEquals(listOf("assistant", "sessions", NEW_ROUTE), places.map { p -> p.route })
            }
            assertTrue(fx.sent.none { "\"new_session\"" in it })
        }
    }
}
