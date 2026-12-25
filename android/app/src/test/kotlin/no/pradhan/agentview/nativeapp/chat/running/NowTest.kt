package no.pradhan.agentview.nativeapp.chat.running

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.composer.startsHere
import no.pradhan.agentview.nativeapp.chat.composer.stoppedLast
import no.pradhan.agentview.nativeapp.chat.transcript.duration
import no.pradhan.agentview.nativeapp.chat.transcript.stepLabel
import no.pradhan.agentview.nativeapp.chat.transcript.stepWords
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    @Serializable
    private data class Time(val ms: Long, val text: String)

    @Serializable
    private data class Connector(val tool: String, val did: String, val doing: String)

    @Serializable
    private data class Did(val tool: String, val input: JsonObject, val text: String)

    @Serializable
    private data class Stop(val events: List<String>, val `is`: Boolean)

    @Serializable
    private data class Start(val events: List<ChatEvent>, val `is`: Boolean)

    @Serializable
    private data class Words(
        val times: List<Time>,
        val connectors: List<Connector>,
        val steps: List<Did>,
        val stoppedLast: List<Stop>,
        val startsHere: List<Start>
    )

    @Test fun timesAndConnectorStepsReadAsOnTheDesktop() {
        val words = protocolJson.decodeFromString<Words>(File("../../shared/fixtures/work-words.json").readText())
        for (t in words.times) assertEquals(t.text, duration(t.ms))
        val session = protocolJson.decodeFromString<SessionInfo>(
            """{"id": "c", "running": true, "turn": {"startedAt": 1, "tokens": 0}}"""
        )
        for (c in words.connectors) {
            val use = ChatEvent("t", "tool_use", name = c.tool, summary = c.did, doing = c.doing, at = 1)
            val label = stepLabel(use)
            assertEquals(c.did, "${label.verb} ${label.obj}")
            assertEquals(c.doing, nowLine(session, listOf(use), "")?.text)
            // An older server sends only the name.
            assertFalse(c.tool, '_' in stepLabel(use.copy(summary = c.tool)).obj)
        }
    }

    @Test fun aStepAndTheBoxAfterYouStoppedReadAsOnTheDesktop() {
        val words = protocolJson.decodeFromString<Words>(File("../../shared/fixtures/work-words.json").readText())
        for (s in words.steps) {
            assertEquals(s.text, stepWords(ChatEvent("t", "tool_use", name = s.tool, input = s.input), "/r"))
        }
        for (s in words.startsHere) assertEquals("${s.events}", s.`is`, startsHere(s.events))
        for (s in words.stoppedLast) {
            val events = s.events.map {
                ChatEvent("e", if (it == "user") "user" else "result", stopped = it == "stopped")
            }
            assertEquals("${s.events}", s.`is`, stoppedLast(events))
        }
    }

    @Test fun theLastLineReadsAsOnTheDesktop() {
        val cases = protocolJson.decodeFromString<List<Case>>(File("../../shared/fixtures/now-line.json").readText())
        for (c in cases) {
            val line = nowLine(c.session, c.events, c.session.cwd)
            val got = line?.let { Line(it.text, it.since?.let { at -> workTime(c.now - at) }.orEmpty()) }
            assertEquals(c.name, c.expected, got)
        }
    }
}
