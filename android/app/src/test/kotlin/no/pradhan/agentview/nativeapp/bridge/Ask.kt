package no.pradhan.agentview.nativeapp.bridge

import android.os.Looper
import androidx.compose.ui.test.junit4.ComposeTestRule
import org.robolectric.Shadows.shadowOf
import java.net.HttpURLConnection
import java.net.URL
import java.time.Duration
import java.util.concurrent.CompletableFuture

private const val WAIT_MS = 10_000L

// One word sent over HTTP, as scripts/apps.ts does it, while the main thread goes on.
internal fun ComposeTestRule.ask(word: String, body: String = ""): String {
    val bridge = Bridge(port = 0).apply { start() }
    val answer = CompletableFuture.supplyAsync {
        val call = URL("http://127.0.0.1:${bridge.port}/$word").openConnection() as HttpURLConnection
        call.doOutput = true
        call.outputStream.use { it.write(body.toByteArray()) }
        (if (call.responseCode < HttpURLConnection.HTTP_BAD_REQUEST) call.inputStream else call.errorStream)
            .use { it.readBytes().decodeToString() }
    }
    waitUntil(WAIT_MS) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(TICK_MS))
        answer.isDone
    }
    bridge.close()
    waitForIdle()
    return answer.get()
}
