package no.pradhan.agentview.nativeapp.app.share

import android.app.Application
import android.app.job.JobScheduler
import android.content.Context
import android.net.Uri
import android.os.Looper
import kotlinx.coroutines.runBlocking
import no.pradhan.agentview.nativeapp.app.hub.DEFAULT_ORIGIN
import no.pradhan.agentview.nativeapp.app.hub.cancelUnsent
import no.pradhan.agentview.nativeapp.chat.CHAT
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.Outbox
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.io.InputStream
import java.util.Collections

private const val LIVE = "data: {\"type\":\"live\",\"chats\":[]}\n\n"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val photo = Uri.parse("content://photos/1")
    private val broken = Uri.parse("content://photos/2")
    private val uploads = Collections.synchronizedList(mutableListOf<String>())
    private val away = mutableSetOf<String>()

    private fun mac() = ChatFixture(mapOf("/api/events" to LIVE), readOnly = false, files = { u ->
        if (u.path in away) error("away")
        if (u.path == "/api/paste") """{"path":"/tmp/shared.jpg"}""".toByteArray().also { uploads += u.query } else null
    }).apply {
        shadowOf(app.contentResolver).registerInputStreamSupplier(photo) { "jpg".byteInputStream() }
        shadowOf(app.contentResolver).registerInputStreamSupplier(broken) { error("gone") }
        show(emptyList())
        hub._connected.value = false
    }

    private fun ChatFixture.share(text: String?, vararg uris: Uri): SharedItem {
        hub.receive(text, null, uris.toList())
        waitFor { hub.shared.value!!.files.none { it.state == FileState.Reading } }
        return hub.shared.value!!
    }

    private fun ChatFixture.send(item: SharedItem) {
        assertTrue(hub.shareToChat(CHAT, item))
        hub.shared.value = null
    }

    private fun kept() = shareFolder(app).walk().filter { it.isFile }.count()

    @Test fun aPhotoSharedWhileTheMacIsAwayIsInTheChatOnce() = mac().use {
        away += "/api/cmd"
        send(share("Look", photo))
        // As after a restart of the phone.
        val stored = Outbox(PrefsKeyValue(app.getSharedPreferences("agentview", Context.MODE_PRIVATE)))
        assertEquals("Look", stored.items.value.single().text)
        assertEquals("jpg", File(stored.items.value.single().files.single().path).readText())

        // The network drops after the photo arrived and before its words did.
        runBlocking { hub.outbox.sendShares() }
        assertEquals(emptyList<String>(), sent.filter { "Look" !in it })
        assertEquals(1, hub.outbox.items.value.size)
        sent.clear()
        away.clear()
        hub.connect()
        waitFor { hub.outbox.items.value.isEmpty() }
        assertEquals(1, sent.size)
        assertTrue(sent.single(), "Look\\n[" in sent.single() && "/tmp/shared.jpg]" in sent.single())
        assertEquals(1, uploads.size)
        assertEquals(0, kept())
    }

    @Test fun anOldMessageGoesToTheUsualAddressWhenNoneWasSaved() {
        val old = """[{"id":"1","chat":"$CHAT","text":"Look"}]"""
        app.getSharedPreferences("agentview", Context.MODE_PRIVATE).edit().putString("outbox", old).commit()
        assertEquals(DEFAULT_ORIGIN, outboxOf(app).items.value.single().mac)
    }

    @Test fun itGoesWithoutTheAppBeingOpened() = mac().use {
        away += "/api/paste"
        send(share("Look", photo))
        assertEquals(1, app.getSystemService(JobScheduler::class.java).allPendingJobs.size)
        assertFalse(runBlocking { hub.outbox.sendShares() })
        assertEquals(emptyList<String>(), sent)
        away.clear()
        assertTrue(runBlocking { hub.outbox.sendShares() })
        assertEquals(1, sent.size)
    }

    @Test fun takenBackIsOnThePageAgainWithItsFile() = mac().use {
        send(share("Look", photo))
        hub.cancelUnsent(hub.outbox.items.value.single().id, CHAT, "")
        assertEquals(0, hub.outbox.items.value.size)
        val back = hub.shared.value!!
        assertTrue(back.ready)
        assertEquals("Look", back.text)
        hub.dropShared()
        assertEquals(0, kept())
    }

    @Test fun aFileThatCannotBeReadHoldsTheMessageUntilItIsLeftOut() = mac().use {
        val item = share("Look", photo, broken)
        assertFalse(item.ready)
        assertEquals(listOf(null, "Cannot be read"), item.files.map { it.problem })
        assertTrue(item.without(item.files[1]).ready)
    }

    @Test fun aFileOverTheLimitIsRefusedBeforeSending() {
        val to = File(app.cacheDir, "copy")
        val big = object : InputStream() {
            var left = MAX_FILE_BYTES + 1
            override fun read() = if (left-- > 0) 0 else -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                val n = minOf(len.toLong(), left).toInt()
                left -= n
                return if (n == 0) -1 else n
            }
        }
        shadowOf(app.contentResolver).registerInputStream(photo, big)
        val f = keepFile(app, photo, to)
        assertEquals("Larger than 100 MB, so it cannot be sent", f.problem)
        assertFalse(SharedItem("Look", files = listOf(f)).ready)
        assertFalse(to.exists())
        big.left = MAX_FILE_BYTES
        assertEquals(null, keepFile(app, photo, to).problem)
        to.delete()
    }

    private fun ChatFixture.use(test: ChatFixture.() -> Unit) = try {
        test()
    } finally {
        close()
    }

    private fun waitFor(done: () -> Boolean) {
        val end = System.currentTimeMillis() + WAIT_MS
        while (!done() && System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
        assertTrue(done())
    }
}

private const val WAIT_MS = 10_000L
