package no.pradhan.agentview.nativeapp.app.hub

import org.junit.Assert.assertEquals
import org.junit.Test

class ReconnectRefreshTest {
    // Runs reconnects at the given times (ms) and lists, per reconnect, whether it refetched and whether it flushed.
    private fun reconnects(vararg at: Long, forceBefore: Set<Int> = emptySet()): List<Pair<Boolean, Boolean>> {
        var now = 0L
        val gate = ReconnectRefresh { now }
        return at.mapIndexed { i, t ->
            now = t
            if (i in forceBefore) gate.force()
            var refetched = false
            var flushed = false
            gate.onConnected(refresh = { refetched = true }, flush = { flushed = true })
            refetched to flushed
        }
    }

    @Test fun reconnectsUnder30sApartRefetchOnceAndFlushEveryTime() {
        assertEquals(
            listOf(true to true, false to true, true to true),
            reconnects(1_000, 6_000, 37_000),
        )
    }

    @Test fun theFirstConnectAlwaysRefetches() {
        assertEquals(listOf(true to true), reconnects(0))
    }

    @Test fun aManualRefreshRefetchesInsideTheWindow() {
        assertEquals(
            listOf(true to true, true to true, false to true),
            reconnects(1_000, 3_000, 5_000, forceBefore = setOf(1)),
        )
    }

    @Test fun anotherServerRefetchesInsideTheWindow() {
        var now = 0L
        val gate = ReconnectRefresh { now }
        val fetched = listOf("a", "a", "b").map { server ->
            now += 1_000
            var refetched = false
            gate.onConnected(refresh = { refetched = true }, flush = {}, server = server)
            refetched
        }
        assertEquals(listOf(true, false, true), fetched)
    }
}
