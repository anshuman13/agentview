package no.pradhan.agentview.nativeapp.codex.meetings

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.sameEvent
import no.pradhan.agentview.nativeapp.codex.uniqueEvents
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class MeetingSpeedTest {
    private val now = 1_790_000_000_000L
    private val titles = listOf("Standup", "Weekly plan", "Plan weekly budget", "Review", "Flight to Oslo", "1:1 Anna")

    private fun row(table: String, id: String, vararg f: Pair<String, Any?>) = Row(
        table,
        id,
        "work",
        f = f.filter { it.second != null }.associate { (k, v) ->
            k to if (v is Number) JsonPrimitive(v) else JsonPrimitive(v.toString())
        }
    )

    private fun meetings(n: Int) = List(n) { i ->
        val start = now + (i / 5 - n / 5 + 8) * DAY_MS + i % 5 * 30 * MINUTE_MS
        val people = """["guest${i % 7}@example.com", "guest${i % 3}@example.com", "Person ${i % 11}"]"""
        row(
            "meetings",
            "cal:$i",
            "title" to titles[i % titles.size],
            "starts_at" to start,
            "ends_at" to start + 30 * MINUTE_MS,
            "people" to people
        )
    }

    private val items = List(500) { row("items", "i$it", "meeting_id" to "cal:${it * 2}", "status" to "open") }

    @Test fun aThousandMeetingsPrepareInUnder50Ms() {
        val rows = meetings(1000)
        val times = List(15) {
            val from = System.nanoTime()
            meetingList(rows, items, now)
            (System.nanoTime() - from) / 1_000_000.0
        }
        val usual = times.sorted()[times.size / 2]
        assertTrue("$usual ms of $times", usual < 50)
    }

    @Test fun uniqueEventsKeepsTheSameRowsAsComparingEveryPair() {
        val rnd = Random(7)
        repeat(200) {
            val rows = List(60) {
                val start = rnd.nextInt(4).takeIf { it > 0 }
                val end = rnd.nextInt(3).takeIf { it > 0 }
                val title = titles[rnd.nextInt(titles.size)].takeIf { rnd.nextInt(9) > 0 }
                row("meetings", "m${rnd.nextInt(80)}", "title" to title, "starts_at" to start, "ends_at" to end)
            }
            val kept = ArrayList<Row>()
            for (r in rows) if (kept.none { sameEvent(it, r) }) kept.add(r)
            assertEquals(kept, uniqueEvents(rows))
        }
    }
}
