package no.pradhan.agentview.nativeapp.app.push

import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.net.KeyValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val NOW = 1_000_000L
private const val HOUR = 3_600_000L

class NoticeLogTest {
    private val store = object : KeyValue {
        val values = mutableMapOf<String, String?>()
        override fun get(key: String) = values[key]
        override fun put(key: String, value: String?) { values[key] = value }
    }

    // A new log each time, as after Android stopped the app.
    private fun first(way: Way, n: Notice, now: Long = NOW) = NoticeLog(store).first(way, n, now)

    private val done = Notice(NoticeKind.Finished, "c1", "T", "B")
    private fun ask(id: String) = Notice(NoticeKind.Approval, "c1", "T", "B", requestId = id)

    @Test fun aNoticeThatComesBothWaysShowsOnceInEitherOrder() {
        for ((a, b) in listOf(Way.Stream to Way.Push, Way.Push to Way.Stream)) {
            for (n in listOf(done, ask("p-$a"), done.copy(run = true, runId = "r-$a"))) {
                assertTrue("$a", first(a, n))
                assertFalse("$b", first(b, n, NOW + 5_000))
                assertTrue("a match counts once", first(b, n, NOW + 6_000))
                store.values.clear()
            }
        }
    }

    @Test fun twoQuestionsInARowBothShow() {
        assertEquals(listOf(true, true), listOf(first(Way.Push, ask("q1")), first(Way.Push, ask("q2"))))
        assertEquals(listOf(false, false), listOf(first(Way.Stream, ask("q1")), first(Way.Stream, ask("q2"))))
        assertTrue(first(Way.Stream, ask("q3")))
        assertTrue(first(Way.Push, ask("q4")))
    }

    @Test fun theSameWayNeverCancelsItself() {
        assertTrue(first(Way.Push, done))
        assertTrue(first(Way.Push, done, NOW + 1_000))
    }

    @Test fun anEndMatchesByTheTimeItHappenedHoweverLateItArrives() {
        assertTrue(first(Way.Stream, done.copy(at = NOW)))
        assertFalse(first(Way.Push, done.copy(at = NOW + 1_000), NOW + HOUR))
        assertTrue(first(Way.Stream, done.copy(at = NOW)))
        assertTrue("another turn", first(Way.Push, done.copy(at = NOW + 61_000)))
    }

    @Test fun aRunThatEndedBadlyIsTheSameRun() {
        assertTrue(first(Way.Stream, done.copy(runId = "r1")))
        assertFalse(first(Way.Push, done.copy(kind = NoticeKind.Failed, runId = "r1")))
    }

    @Test fun aRequestTheStreamCouldNotReadMatchesAndAQuietChatDoesNot() {
        assertTrue(first(Way.Stream, ask("")))
        assertTrue("a quiet chat", first(Way.Push, ask("")))
        assertFalse(first(Way.Push, ask("p1")))
        assertTrue(first(Way.Stream, ask("").copy(runId = "r1")))
        assertTrue("the run ended after it waited", first(Way.Push, done.copy(runId = "r1")))
        assertFalse("the run waits", first(Way.Push, ask("").copy(runId = "r1")))
    }
}
