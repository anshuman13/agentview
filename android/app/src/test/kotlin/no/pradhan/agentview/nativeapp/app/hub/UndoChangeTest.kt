package no.pradhan.agentview.nativeapp.app.hub

import android.os.Looper
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.chat.EDITED
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.net.URI
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class UndoChangeTest {
    // Without the time of the read the server can't refuse an undo that would take out newer text.
    @Test fun undoOfOneChangeSendsWhenTheFileWasRead() {
        val asked = CopyOnWriteArrayList<URI>()
        val fixture = ChatFixture(readOnly = false, files = {
            asked += it
            null
        })
        try {
            val read = 1797917169903.8167
            var done = false
            fixture.hub.undoChange(EDITED, "text", read) { done = true }
            val end = System.currentTimeMillis() + 10_000L
            while (!done && System.currentTimeMillis() < end) {
                shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(10)
            }
            val sent = asked.single { "undo=1" in it.query.orEmpty() }.query.split('&')
            assertEquals(read, sent.first { it.startsWith("mtime=") }.removePrefix("mtime=").toDouble(), 0.0)
        } finally {
            fixture.close()
        }
    }
}
