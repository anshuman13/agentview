package no.pradhan.agentview.nativeapp.bridge

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch

// The cases of the Mac's desktop/app/src/shell/settle.rs, with the phone's longer quiet time.
class SettleTest {
    private val rest = Seen(linked = true, requests = emptyList(), frame = false, layout = 1L)

    // Looks once per tick at what `at` shows, until it is settled or gives up.
    private fun run(settle: Settle = Settle(), at: (Long) -> Seen): String {
        return try {
            generateSequence(0L) { it + TICK_MS }.firstNotNullOf { settle.look(it, at(it)) }
        } catch (e: Refused) {
            e.message.orEmpty()
        }
    }

    @Test fun aScreenAtRestSettlesOnceItWasQuiet() = assertEquals("settled in 608 ms", run { rest })

    @Test fun itWaitsForRequestsAndThenForWhatTheyDraw() = assertEquals(
        "settled in 848 ms, waited for requests, text that moved",
        run { ms ->
            val asked = if (ms < 200) listOf("/api/chats") else emptyList()
            rest.copy(requests = asked, layout = if (ms < 240) 1L else 2L)
        }
    )

    @Test fun itWaitsForWhatTheStreamBringsAfterTheRequest() = assertEquals(
        "settled in 1008 ms, waited for requests, text that moved",
        run { ms ->
            val asked = if (ms < 30) listOf("/api/cmd") else emptyList()
            rest.copy(requests = asked, layout = if (ms < 400) 1L else 2L)
        }
    )

    @Test fun aSlowLookIsNotEnough() {
        val settle = Settle()
        assertEquals(null, settle.look(0, rest))
        assertEquals(null, settle.look(700, rest))
    }

    @Test fun itWaitsUntilAllTheServerSentIsHandledAndDrawn() = assertEquals(
        "settled in 2432 ms, waited for news on the stream, text that moved",
        run { ms -> rest.copy(behind = ms < 1500, working = ms in 1500..1799, layout = if (ms < 1810) 1L else 2L) }
    )

    @Test fun itWaitsWhileTheFirstRowsAreAskedForAgain() = assertEquals(
        "settled in 2608 ms, waited for Mordin's first rows, text that moved",
        run { ms -> rest.copy(loading = ms < 2000, layout = if (ms < 2000) 1L else 2L) }
    )

    @Test fun workWithoutEndHoldsItForAWhileOnly() =
        assertEquals("settled in 2000 ms", run { rest.copy(working = true) })

    @Test fun whatATapSentIsAnsweredWhateverTheScreenDoes() = assertEquals(
        "settled in 912 ms, waited for requests",
        run(Settle(drawn = false)) { ms ->
            rest.copy(
                working = ms < 700,
                requests = if (ms in 700..799) listOf("/api/cmd") else emptyList(),
                layout = ms
            )
        }
    )

    @Test fun aThreadAtWorkIsSeen() = runBlocking {
        val (began, end) = CountDownLatch(1) to CountDownLatch(1)
        val job = launch(Dispatchers.IO) {
            began.countDown()
            end.await()
        }
        began.await()
        assertTrue(working(scheduler(), streams = 0))
        end.countDown()
        job.join()
        val idle = "[Pool Size {core = 4, max = 9}, Worker States {CPU = 0, blocking = 1, parked = 2, dormant = 0, " +
            "terminated = 0}, running workers queues = [], global CPU queue size = 0, " +
            "global blocking queue size = 0, x]"
        assertEquals(listOf(true, false), listOf(0, 1).map { working(idle, it) })
    }

    @Test fun aSpinnerDoesNotHoldItButMovingTextDoes() {
        assertEquals("settled in 608 ms, an animation goes on", run { rest.copy(frame = true) })
        assertEquals("not settled in 5008 ms, still waits for text that moved", run { rest.copy(layout = it) })
    }

    @Test fun itSaysWhatItStillWaitsFor() = assertEquals(
        "not settled in 5008 ms, still waits for the server, requests (/api/chats)",
        run { rest.copy(linked = false, requests = listOf("/api/chats", "/api/chats")) }
    )
}
