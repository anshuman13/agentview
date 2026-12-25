package no.pradhan.agentview.nativeapp.bridge

import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-mdpi")
class ActTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun backClosesAMenuThenADialogThenThePage() {
        var menu by mutableStateOf(false)
        var dialog by mutableStateOf(false)
        var left by mutableStateOf(false)
        rule.setContent {
            BackHandler { left = true }
            Button({ dialog = true }) { Text("Open it") }
            if (dialog) {
                Dialog({ dialog = false }) {
                    Button({ menu = true }) { Text("More") }
                    DropdownMenu(menu, { menu = false }) { Text("Delete") }
                }
            }
        }
        assertTrue(rule.ask("click", "Open it").endsWith(": Open it"))
        assertTrue(dialog)
        assertEquals("nothing shows \"Open it\". Shown: More", rule.ask("click", "Open it"))
        rule.ask("click", "\"More\"")
        assertTrue(menu)
        rule.ask("back")
        assertEquals(listOf(false, true, false), listOf(menu, dialog, left))
        rule.ask("back")
        assertEquals(listOf(false, false), listOf(dialog, left))
        rule.ask("back")
        assertTrue(left)
    }

    @Test fun typesInTheFieldThatWasClicked() {
        var typed by mutableStateOf("")
        rule.setContent {
            BasicTextField(typed, { typed = it }, Modifier.semantics { contentDescription = "Message" })
        }
        assertEquals("no text field has the focus: click one first", rule.ask("keys", "text x"))
        rule.ask("click", "Message")
        rule.ask("keys", "text På plass\nBackspace\ntext t")
        assertEquals("På plast", typed)
    }

    @Test fun scrollsAsFarAsAskedAndTapsWhatShows() {
        val scroll = ScrollState(0)
        var tapped = false
        rule.setContent {
            Column(Modifier.fillMaxWidth().verticalScroll(scroll)) {
                Text("Top", Modifier.height(1000.dp))
                Button({ tapped = true }) { Text("Bottom") }
                Text("End", Modifier.height(1000.dp))
            }
        }
        rule.ask("scroll", "600")
        assertEquals(600f, scroll.value.toFloat(), 2f)
        assertFalse(tapped)
        rule.ask("click", "Bottom")
        assertTrue(tapped)
        rule.ask("swipe", "down")
        assertTrue("${scroll.value}", scroll.value < 400)
    }

    @Test fun aLongPressIsNoTap() {
        val got = mutableListOf<String>()
        rule.setContent {
            Text("Row", Modifier.combinedClickable(onLongClick = { got += "held" }, onClick = { got += "clicked" }))
        }
        assertTrue(rule.ask("click", "\"Row\" long").startsWith("held "))
        rule.ask("click", "Row")
        assertEquals(listOf("held", "clicked"), got)
    }
}
