package no.pradhan.agentview.nativeapp.bridge

import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.concurrent.thread

// The phone's test connection for agents, as desktop/app/src/shell/bridge.rs is the Mac's. Debug build on an emulator
// only (BridgeStart), on the emulator's own localhost: `adb forward tcp:<free port> tcp:7779` reaches it.
// `read` lists what the screen says (ScreenText.kt) and `inspect` its layout mistakes (Inspect.kt). `click` taps a text
// or a point, or holds it with `long`, `keys` types, `back` is the Back button, `scroll` and `swipe` move a finger,
// `sent` answers once what a tap asked of the server is answered, `settle` once the screen is at rest (Settle.kt), and
// `theme` says or sets the theme (Look.kt).
class Bridge(port: Int = PORT) {
    private val listener = ServerSocket(port, BACKLOG, InetAddress.getByName("127.0.0.1"))
    val port: Int get() = listener.localPort

    fun start() = thread(name = "bridge", isDaemon = true) {
        while (!listener.isClosed) {
            val socket = try {
                listener.accept()
            } catch (_: IOException) {
                break
            }
            thread(name = "bridge call", isDaemon = true) {
                try {
                    socket.use(::serve)
                } catch (e: IOException) {
                    Log.w(TAG, "a call broke off", e)
                }
            }
        }
    }

    fun close() = listener.close()

    companion object {
        const val PORT = 7779
        const val TAG = "bridge"
        private const val BACKLOG = 50
    }
}

private class Answer(val status: Int, val text: String)

// Why a word could not be done, as its answer says it.
class Refused(val status: Int, message: String) : Exception(message)

private const val OK = 200
const val BAD_REQUEST = 400
const val NOT_FOUND = 404
private const val FAILED = 500
const val TIMED_OUT = 504
private const val LIMIT_S = 20L

private fun serve(socket: Socket) {
    val answer = request(socket.getInputStream())?.let { (path, body) -> answer(path, body) }
        ?: Answer(BAD_REQUEST, "bad request")
    val body = answer.text.toByteArray()
    val head = "HTTP/1.1 ${answer.status} X\r\nContent-Type: text/plain; charset=utf-8\r\n" +
        "Content-Length: ${body.size}\r\nConnection: close\r\n\r\n"
    socket.getOutputStream().run {
        write(head.toByteArray() + body)
        flush()
    }
}

// The path and the body.
private fun request(input: InputStream): Pair<String, String>? {
    val head = generateSequence { line(input)?.ifEmpty { null } }.toList()
    val length = head.firstOrNull { it.startsWith("content-length:", ignoreCase = true) }
    val body = ByteArray(length?.substringAfter(':')?.trim()?.toIntOrNull()?.coerceAtLeast(0) ?: 0)
    DataInputStream(input).readFully(body)
    return head.firstOrNull()?.split(' ')?.getOrNull(1)?.let { it to body.decodeToString() }
}

private fun line(input: InputStream): String? {
    val out = StringBuilder()
    while (true) {
        when (val c = input.read()) {
            -1 -> return out.toString().ifEmpty { null }
            '\n'.code -> return out.toString().trimEnd('\r')
            else -> out.append(c.toChar())
        }
    }
}

private fun answer(path: String, body: String): Answer = try {
    Answer(OK, said(path, body))
} catch (e: Refused) {
    Answer(e.status, e.message.orEmpty())
} catch (_: TimeoutException) {
    Answer(TIMED_OUT, "no answer in ${LIMIT_S}s: the app's main thread is busy")
} catch (e: ExecutionException) {
    Answer(FAILED, e.cause?.stackTraceToString() ?: "failed")
}

private fun said(path: String, body: String): String = when (path) {
    "/read" -> onMain { readScreen() }
    "/inspect" -> onMain(::inspectScreen)
    "/click" -> click(body)
    "/keys" -> type(keys(body))
    "/back" -> onMain(::back)
    "/scroll" -> scroll(body)
    "/swipe" -> swipe(body)
    "/sent" -> sent()
    "/settle" -> settle(body.trim())
    "/theme" -> onMain { theme(body.trim()) }
    else -> throw Refused(
        NOT_FOUND,
        "use /read, /inspect, /click, /keys, /back, /scroll, /swipe, /sent, /settle or /theme"
    )
}

// Views and the semantics tree belong to the main thread.
fun <T> onMain(work: () -> T): T {
    val task = FutureTask(work)
    Handler(Looper.getMainLooper()).post(task)
    return try {
        task.get(LIMIT_S, TimeUnit.SECONDS)
    } catch (e: TimeoutException) {
        task.cancel(false)
        throw e
    } catch (e: ExecutionException) {
        throw e.cause as? Refused ?: e
    }
}
