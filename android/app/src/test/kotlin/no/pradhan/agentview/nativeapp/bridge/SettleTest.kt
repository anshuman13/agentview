package no.pradhan.agentview.nativeapp.bridge

import org.junit.Assert.assertEquals
import org.junit.Test

// The cases of the Mac's desktop/app/src/shell/settle.rs, with the phone's longer quiet time.
class SettleTest {
    private val rest = Seen(linked = true, requests = emptyList(), frame = false, layout = 1L)

    // Looks once per tick at what `at` shows, until it is settled or gives up.
    private fun run(at: (Long) -> Seen): String {
        val settle = Settle()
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

    @Test fun aSpinnerDoesNotHoldItButMovingTextDoes() {
        assertEquals("settled in 608 ms, an animation goes on", run { rest.copy(frame = true) })
        assertEquals("not settled in 5008 ms, still waits for text that moved", run { rest.copy(layout = it) })
    }

    @Test fun itSaysWhatItStillWaitsFor() = assertEquals(
        "not settled in 5008 ms, still waits for the server, requests (/api/chats)",
        run { rest.copy(linked = false, requests = listOf("/api/chats", "/api/chats")) }
    )
}
