package no.pradhan.agentview.nativeapp.chat.allwork

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.WorkPage
import no.pradhan.agentview.nativeapp.net.WorkRow
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

@Serializable
private data class Group(val head: String, val ids: List<String>)

@Serializable
private data class Case(
    val name: String,
    val query: String = "",
    val failed: Boolean = false,
    val groups: List<Group>
)

@Serializable
private data class TimeCase(val row: WorkRow, val now: Long, val time: String, val says: String)

@Serializable
private data class StopCase(val titles: List<String>, val text: String)

@Serializable
private data class Cases(
    val rows: List<WorkRow>,
    val cases: List<Case>,
    val times: List<TimeCase>,
    val stops: List<StopCase>
)

class WorkGroupTest {
    private val all = protocolJson.decodeFromString<Cases>(File("../../shared/fixtures/all-work.json").readText())

    @Test fun theRowsStandAsOnTheDesktop() {
        for (c in all.cases) {
            val got = picked(all.rows, c.query, c.failed).groupBy { it.group }
            assertEquals(c.name, c.groups, got.map { (g, rows) -> Group(g.head, rows.map { it.id }) })
        }
    }

    @Test fun aRowSaysHowLongItTook() {
        for (t in all.times) assertEquals("${t.row}", t.time to t.says, rowTime(t.row, t.now) to rowSays(t.row, t.now))
    }

    @Test fun stopAllNamesWhatStops() {
        for (s in all.stops) assertEquals(s.text, stopText(s.titles))
    }

    @Test fun olderStepsYouLoadedStayWhileAPieceRuns() {
        val row = WorkRow("a", "agent")
        fun page(from: Int, to: Int) =
            WorkPage(row, events = (from..to).map { ChatEvent("e$it", "assistant") }, earlier = from)
        assertEquals(page(1, 9), newest(page(1, 6), page(4, 9)))
        assertEquals(page(8, 9), newest(page(1, 6), page(8, 9)))
        assertEquals(page(4, 9), newest(null, page(4, 9)))
    }
}
