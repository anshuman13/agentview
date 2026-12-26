package no.pradhan.agentview.nativeapp.ops

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.codexZone
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class DeployLogicTest {
    private fun time(at: JsonElement) =
        LocalDateTime.parse(at.jsonPrimitive.content).atZone(codexZone).toInstant().toEpochMilli()

    @Test fun aDeployNamesTheCommitTheQuestionShowed() {
        val v = parseDeployVersion("""{"ref":"main","sha":"abc","question":"Deploy 1 change to prod?","detail":"d"}""")
        assertEquals(
            Json.parseToJsonElement("""{"app":"shop","env":"shop/prod","ref":"main","sha":"abc"}"""),
            Json.parseToJsonElement(deployBody("shop", "shop/prod", v))
        )
    }

    @Test fun putBackSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/deploy-back.json").readText()).jsonArray
        for (c in cases.map { it.jsonObject }) {
            val name = c.getValue("name").jsonPrimitive.content
            val now = time(c.getValue("now"))
            val button = putBack(time(c.getValue("to")), time(c.getValue("runs")), now)
            assertEquals(name, c.getValue("button").jsonPrimitive.content, button)
            val note = leftOut(c.getValue("skipped").jsonArray.map(::time), now)
            assertEquals(name, c.getValue("note").jsonPrimitive.content, note)
        }
    }
}
