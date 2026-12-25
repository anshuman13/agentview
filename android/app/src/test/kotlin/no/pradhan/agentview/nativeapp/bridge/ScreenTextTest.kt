package no.pradhan.agentview.nativeapp.bridge

import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.net.URL
import java.util.concurrent.CompletableFuture

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-mdpi")
class ScreenTextTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun lines(): List<String> {
        val bridge = Bridge(port = 0).apply { start() }
        val answer = CompletableFuture.supplyAsync { URL("http://127.0.0.1:${bridge.port}/read").readText() }
        rule.waitUntil(WAIT_MS) {
            shadowOf(Looper.getMainLooper()).idle()
            answer.isDone
        }
        bridge.close()
        return answer.get().lines()
    }

    // What a line says after its bounds.
    private fun said(lines: List<String>) = lines.map { it.replace(Regex("""^(\d+ ){4}"""), "") }

    @Composable private fun Screen() = Column(Modifier.padding(start = 10.dp)) {
        Row(Modifier.clickable {}) {
            Text("Fix the “login” bug\nå", Modifier.size(200.dp, 40.dp))
        }
        Button({}, enabled = false) { Text("Send") }
        Column(Modifier.size(20.dp).semantics { contentDescription = "Running" }) {}
        BasicTextField("Half a sentence", {})
        Column(Modifier.height(50.dp).verticalScroll(rememberScrollState())) {
            Text("Cut off below", Modifier.height(80.dp))
            Text("Out of sight")
        }
    }

    @Test fun readsEachTextWithItsPlaceAndWhetherATapDoesSomething() {
        rule.setContent { Screen() }
        val lines = lines()
        assertEquals("10 0 200 40 tap text \"Fix the “login” bug\\nå\"", lines[1])
        assertEquals(
            listOf(
                "window 1",
                "tap text \"Fix the “login” bug\\nå\"",
                "text \"Send\"",
                "description \"Running\"",
                "tap text \"Half a sentence\"",
                "text \"Cut off below\""
            ),
            said(lines)
        )
        assertEquals("50", lines.last().split(' ')[3])
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Test
    fun readsDialogsAndSheetsAsWindowsInFront() {
        rule.setContent {
            Text("Page")
            ModalBottomSheet({}) { Text("In the sheet") }
            Dialog({}) { Text("In the dialog") }
        }
        val said = said(lines())
        val order = listOf("text \"Page\"", "text \"In the sheet\"", "text \"In the dialog\"").map(said::indexOf)
        assertTrue("$said", order.all { it > 0 } && order == order.sorted())
        assertEquals(3, said.count { it.startsWith("window ") })
    }

    @Test fun saysThatASystemDialogIsNotRead() {
        val mark = Mark("Page", described = false, IntRect(1, 2, 4, 6), tap = false)
        val lines = readScreen(listOf(ShownWindow(focused = false, listOf(mark)))).lines()
        assertEquals("1 2 3 4 text \"Page\"", lines[1])
        assertTrue(lines[2], lines[2].startsWith("Not read: the app is not in front."))
    }
}

private const val WAIT_MS = 10_000L
