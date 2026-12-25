package no.pradhan.agentview.nativeapp.bridge

import android.os.Handler
import android.os.Looper
import android.util.Log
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
// `read` lists what the screen says (ScreenText.kt).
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

private const val OK = 200
private const val BAD_REQUEST = 400
private const val NOT_FOUND = 404
private const val FAILED = 500
private const val TIMED_OUT = 504
private const val LIMIT_S = 20L

private fun serve(socket: Socket) {
    val answer = request(socket.getInputStream())?.let(::answer) ?: Answer(BAD_REQUEST, "bad request")
    val body = answer.text.toByteArray()
    val head = "HTTP/1.1 ${answer.status} X\r\nContent-Type: text/plain; charset=utf-8\r\n" +
        "Content-Length: ${body.size}\r\nConnection: close\r\n\r\n"
    socket.getOutputStream().run {
        write(head.toByteArray() + body)
        flush()
    }
}

// The path of the request. Its body is read too: closing with unread bytes would reset the connection.
private fun request(input: InputStream): String? {
    val head = generateSequence { line(input)?.ifEmpty { null } }.toList()
    val length = head.firstOrNull { it.startsWith("content-length:", ignoreCase = true) }
    repeat(length?.substringAfter(':')?.trim()?.toIntOrNull() ?: 0) { input.read() }
    return head.firstOrNull()?.split(' ')?.getOrNull(1)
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

private fun answer(path: String): Answer = when (path) {
    "/read" -> onMain { readScreen() }
    else -> Answer(NOT_FOUND, "use /read")
}

// Views and the semantics tree belong to the main thread.
private fun onMain(work: () -> String): Answer {
    val task = FutureTask(work)
    Handler(Looper.getMainLooper()).post(task)
    return try {
        Answer(OK, task.get(LIMIT_S, TimeUnit.SECONDS))
    } catch (_: TimeoutException) {
        task.cancel(false)
        Answer(TIMED_OUT, "no answer in ${LIMIT_S}s: the app's main thread is busy")
    } catch (e: ExecutionException) {
        Answer(FAILED, e.cause?.stackTraceToString() ?: "failed")
    }
}
