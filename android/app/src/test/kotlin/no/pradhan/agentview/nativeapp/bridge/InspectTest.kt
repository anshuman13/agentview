package no.pradhan.agentview.nativeapp.bridge

import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.isDebugInspectorInfoEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val LONG = "Fix the login bug on the second page"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-xhdpi")
class InspectTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Before fun nameBackgrounds() {
        isDebugInspectorInfoEnabled = true
    }

    @After fun stopNaming() {
        isDebugInspectorInfoEnabled = false
    }

    private fun show(content: @Composable () -> Unit) = rule.setContent {
        CompositionLocalProvider(LocalTextStyle provides TextStyle(fontSize = 14.sp), content)
    }

    // Each problem without its places.
    private fun found(content: @Composable () -> Unit): List<String> {
        show(content)
        return rule.ask("inspect").lines().filter { it.isNotEmpty() }.map { it.replace(Regex("""( -?\d+){4}"""), "") }
    }

    @Test fun tellsACutTextFromAShortenedOne() {
        val found = found {
            Column {
                Text("Fits")
                Text(LONG, Modifier.width(80.dp), softWrap = false)
                Text("One line of $LONG", Modifier.width(80.dp), maxLines = 1)
                Text("Low", Modifier.height(8.dp))
                Text("Short $LONG", Modifier.width(80.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("Row $LONG", Modifier.width(80.dp), softWrap = false, overflow = TextOverflow.Ellipsis)
                Text("Wraps $LONG", Modifier.width(80.dp))
                BasicTextField("Typed $LONG", {}, Modifier.width(80.dp), singleLine = true)
            }
        }
        val expected = listOf(
            "cut \"$LONG\" right",
            "cut \"One line of $LONG\" bottom",
            "cut \"Low\" bottom",
            "shortened \"Short $LONG\"",
            "shortened \"Row $LONG\""
        )
        assertEquals(expected, found)
    }

    @Test fun aTextSetToTheMiddleOrTheEndOfItsRoomIsWhole() {
        val found = found {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Middle $LONG", Modifier.widthIn(max = 360.dp), textAlign = TextAlign.Center)
                Text("End $LONG", Modifier.widthIn(max = 360.dp), textAlign = TextAlign.End)
                Text("Wraps $LONG", Modifier.widthIn(max = 80.dp), textAlign = TextAlign.Center)
            }
        }
        assertEquals(emptyList<String>(), found)
    }

    @Test fun aListScrollsOnButABoxInItStillCuts() {
        val found = found {
            Column {
                Column(Modifier.height(30.dp).verticalScroll(rememberScrollState())) {
                    Text("Boxed", Modifier.height(8.dp))
                    Text("Goes on", Modifier.padding(top = 10.dp))
                    Text("Out of sight")
                }
                LazyColumn(Modifier.height(30.dp)) { items(9) { Text("Row $it") } }
                Column(Modifier.height(10.dp).verticalScroll(rememberScrollState(), reverseScrolling = true)) {
                    Text("From the end")
                }
            }
        }
        assertEquals(listOf("cut \"Boxed\" bottom"), found)
    }

    @Test fun findsOverlapsButNotWithAPageBehind() {
        val found = found {
            Box {
                Text("Page behind")
                Box(Modifier.fillMaxSize().background(Color.White)) {
                    Text("In front")
                    Text("Over it", Modifier.offset(x = 10.dp))
                }
            }
        }
        assertEquals(listOf("overlap \"In front\" with \"Over it\""), found)
    }

    @Test fun findsWhatIsPastTheScreen() {
        val found = found {
            Box {
                Text("Half in", Modifier.offset(x = (-10).dp))
                Box(Modifier.offset(x = 360.dp, y = 40.dp).size(60.dp, 20.dp).clickable {}) { Text("Go") }
                Text("Beside", Modifier.offset(x = (-300).dp))
            }
        }
        assertEquals(listOf("outside \"Half in\" left", "outside \"Go\" right"), found)
    }

    @Test fun placesAreInPixelsAndInsideThePaddingOfATap() {
        show {
            Text(LONG, Modifier.clickable {}.padding(start = 20.dp).width(80.dp), softWrap = false)
        }
        assertEquals("cut 40", rule.ask("inspect").split(' ').take(2).joinToString(" "))
    }
}
