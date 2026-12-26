package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class MemoryFilesTest {
    @Test fun aFolderNamesItsFiles() {
        for (c in Json.parseToJsonElement(File("../../shared/fixtures/memory-files.json").readText()).jsonArray) {
            val files = protocolJson.decodeFromJsonElement<List<MemoryFile>>(c.jsonObject.getValue("files"))
            val want = c.jsonObject.getValue("want").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(want, files.map { memoryTitle(it, "/w/demo", files) })
        }
    }

    @Test fun ruleFileIsTheFirstInstructionFileInTheFolder() {
        assertEquals(
            "AGENTS.md",
            ruleFile("/Users/me/repo", listOf("/Users/me/repo/AGENTS.md", "/Users/me/.codex/AGENTS.md"))
        )
        assertEquals("CLAUDE.md", ruleFile("/Users/me/repo", emptyList()))
    }
}
