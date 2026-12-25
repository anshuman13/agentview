package no.pradhan.agentview.nativeapp.chat.composer

import android.net.Uri
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.app.ActivityOptionsCompat
import no.pradhan.agentview.nativeapp.app.hub.openNew
import no.pradhan.agentview.nativeapp.chat.CWD
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.finishedTurn
import no.pradhan.agentview.nativeapp.chat.start.NewChatPage
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch

private const val WAIT_MS = 15_000L
private const val OTHER = "other"

// Several files picked in one go upload in that order, and more can be added meanwhile.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class AttachScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val up = CountDownLatch(1)

    // The first upload is slow.
    private val fx = ChatFixture(readOnly = false) { uri ->
        uri.query?.takeIf { uri.path == "/api/paste" }?.substringAfter("name=")?.let { name ->
            if (name == "1.txt") up.await()
            """{"path":"/up/$name"}""".toByteArray()
        }
    }

    // What the next pick gives back.
    private var picks = emptyList<Uri>()
    private val picker = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(
                requestCode: Int,
                contract: ActivityResultContract<I, O>,
                input: I,
                options: ActivityOptionsCompat?
            ) {
                dispatchResult(requestCode, picks)
            }
        }
    }

    @After fun close() {
        up.countDown()
        fx.close()
    }

    private fun pick(numbers: IntRange) {
        val files = shadowOf(rule.activity.contentResolver)
        picks = numbers.map { n ->
            Uri.parse("content://files/$n.txt").also { files.registerInputStream(it, "$n".byteInputStream()) }
        }
        rule.onNodeWithContentDescription("Add files").performClick()
        rule.onNodeWithText("Files").performClick()
    }

    @Test fun eightFilesArriveInOrderAndOneMoreIsAddedMeanwhile() {
        fx.show(finishedTurn())
        rule.runOnUiThread { fx.hub.openNew(CWD) }
        rule.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides picker) {
                AgentViewTheme("light") { NewChatPage(fx.hub) {} }
            }
        }
        pick(1..8)
        rule.waitUntilAtLeastOneExists(hasText("Uploading"), WAIT_MS)
        pick(9..9)
        assertEquals(emptyList<String>(), fx.hub.fresh.state.value.marks)
        up.countDown()
        rule.waitUntil(WAIT_MS) {
            // What the uploads do on the main thread between two of them.
            shadowOf(Looper.getMainLooper()).idle()
            fx.hub.fresh.state.value.marks.size == 9
        }
        assertEquals((1..9).map { "[File: /up/$it.txt]" }, fx.hub.fresh.state.value.marks)
        rule.waitUntilDoesNotExist(hasText("Uploading"), WAIT_MS)
    }

    // The chat is left before its file is there, and you wrote more by then.
    @Test fun aLateFileJoinsTheNewestWords() {
        val box = fx.hub.boxFiles
        val pick = { n: String, size: Long -> box.add(OTHER, Picked(n, "text/plain", size) { n.toByteArray() }) }
        fx.hub.setDraft(OTHER, "Use")
        pick("1.txt", 1)
        pick("film.mov", MAX_FILE_BYTES + 1)
        assertEquals(listOf(FileState.Uploading, FileState.Large), box.rows(OTHER).map { it.state })
        fx.hub.setDraft(OTHER, "Use these")
        up.countDown()
        rule.waitUntil(WAIT_MS) {
            shadowOf(Looper.getMainLooper()).idle()
            !holds(box.rows(OTHER))
        }
        assertEquals("Use these [File: /up/1.txt] ", fx.hub.draft(OTHER))
        assertEquals(listOf("1.txt", "film.mov"), box.rows(OTHER).map { it.name })
    }

    // Added while the chat starts, and still on its way when the chat opens.
    @Test fun aLateFileForAStartingChatGoesToThatChat() {
        val box = fx.hub.boxFiles
        fx.hub.fresh.added.value = listOf("[File: /up/0.txt]")
        box.add(NEXT_BOX, Picked("1.txt", "text/plain", 1) { "1".toByteArray() })
        box.move(NEXT_BOX, OTHER)
        fx.hub.setDraft(OTHER, "Use [File: /up/0.txt] ")
        up.countDown()
        rule.waitUntil(WAIT_MS) {
            shadowOf(Looper.getMainLooper()).idle()
            !holds(box.rows(OTHER))
        }
        assertEquals("Use [File: /up/0.txt] [File: /up/1.txt] ", fx.hub.draft(OTHER))
    }
}
