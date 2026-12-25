package no.pradhan.agentview.nativeapp.net

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class EventStreamTest {
    private fun becomes(waiting: Int, stream: EventStream) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (stream.waiting != waiting && System.nanoTime() < end) Thread.sleep(5)
        assertEquals(waiting, stream.waiting)
    }

    // The test bridge takes the app for busy while more threads work than `waiting` says.
    @Test fun anOpenStreamWaitsButNotWhileItHandlesNews() {
        val (news, handled) = CountDownLatch(1) to CountDownLatch(1)
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            val stream = EventStream(
                CoroutineScope(SupervisorJob()),
                url = { "http://127.0.0.1:${server.localPort}/api/events" },
                onConnected = {},
                onData = {
                    news.countDown()
                    handled.await()
                }
            )
            stream.start()
            server.accept().use { socket ->
                val out = socket.getOutputStream()
                out.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n".toByteArray())
                becomes(1, stream)
                out.write("id: 7\ndata: x\n\n".toByteArray())
                assertTrue(news.await(5, TimeUnit.SECONDS))
                assertEquals(0, stream.waiting)
                handled.countDown()
                becomes(1, stream)
                assertEquals("7", stream.lastId)
                stream.stop()
                becomes(0, stream)
            }
        }
    }
}
