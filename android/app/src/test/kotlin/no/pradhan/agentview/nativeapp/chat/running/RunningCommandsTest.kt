package no.pradhan.agentview.nativeapp.chat.running

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.needsState
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

@Serializable
private data class CommandCase(val name: String, val chat: LiveChat, val state: String)

class RunningCommandsTest {
    @Test fun aChatThatWaitsForItsCommandWorks() {
        val file = Json.parseToJsonElement(File("../../shared/fixtures/agent-rows.json").readText()).jsonObject
        for (c in protocolJson.decodeFromJsonElement<List<CommandCase>>(file.getValue("commands"))) {
            assertEquals(c.name, c.state, c.chat.needsState()?.name?.lowercase())
        }
    }
}
