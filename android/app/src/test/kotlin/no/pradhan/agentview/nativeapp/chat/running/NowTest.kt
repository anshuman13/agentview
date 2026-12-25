package no.pradhan.agentview.nativeapp.chat.running

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class NowTest {
    @Serializable
    private data class Line(val text: String, val time: String)

    @Serializable
    private data class Case(
        val name: String,
        val session: SessionInfo,
        val events: List<ChatEvent>,
        val now: Long,
        val expected: Line?
    )

    @Test fun theLastLineReadsAsOnTheDesktop() {
        val cases = protocolJson.decodeFromString<List<Case>>(File("../../shared/fixtures/now-line.json").readText())
        for (c in cases) {
            val line = nowLine(c.session, c.events, c.session.cwd)
            val got = line?.let { Line(it.text, it.since?.let { at -> workTime(c.now - at) }.orEmpty()) }
            assertEquals(c.name, c.expected, got)
        }
    }
}
