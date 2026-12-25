package no.pradhan.agentview.nativeapp.sessions

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

internal class NeedsYouCase(
    val name: String,
    val chats: List<LiveChat>,
    val expected: List<Pair<String, ChatState>>,
    val states: Map<String, ChatState?>,
    val next: Map<String, String?>
)

private fun state(e: JsonElement) = when (val s = e.jsonPrimitive.contentOrNull) {
    null -> null
    "needs" -> ChatState.Needs
    "later" -> ChatState.Later
    "failed" -> ChatState.Failed
    "finished" -> ChatState.Done
    "running" -> ChatState.Running
    else -> error("no state $s")
}

// shared/fixtures/needs-you.json, which the server and desktop suites also run.
internal fun needsYouCases(): List<NeedsYouCase> =
    Json.parseToJsonElement(File("../../shared/fixtures/needs-you.json").readText()).jsonArray.map { it.jsonObject }
        .map { c ->
            NeedsYouCase(
                c.getValue("name").jsonPrimitive.content,
                protocolJson.decodeFromJsonElement(c.getValue("chats")),
                c.getValue(
                    "expected"
                ).jsonArray.map { it.jsonArray[0].jsonPrimitive.content to state(it.jsonArray[1])!! },
                c["states"]?.jsonObject?.mapValues { state(it.value) }.orEmpty(),
                c["next"]?.jsonObject?.mapValues { it.value.jsonPrimitive.contentOrNull }.orEmpty()
            )
        }

class NeedsYouTest {
    @Test fun sharedCases() {
        val cases = needsYouCases()
        assertTrue(cases.isNotEmpty())
        for (c in cases) {
            assertEquals(c.name, c.expected, needsYou(c.chats).map { it.chat.id to it.state })
            for ((id, want) in c.states) assertEquals(c.name, want, c.chats.first { it.id == id }.needsState())
            for ((here, want) in c.next) assertEquals("${c.name}: after $here", want, nextWaiting(c.chats, here)?.id)
        }
    }
}
