package no.pradhan.agentview.nativeapp.chat.old

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.Archived
import no.pradhan.agentview.nativeapp.ui.MdBlock
import no.pradhan.agentview.nativeapp.ui.foundBlock
import no.pradhan.agentview.nativeapp.ui.foundLine
import no.pradhan.agentview.nativeapp.ui.parseMarkdown
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

// The cases in shared/fixtures/found-line.json also run in the desktop app.
class FoundLineTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/found-line.json").readText()).jsonObject
    private fun JsonObject.str(key: String) = get(key)?.jsonPrimitive?.contentOrNull
    private fun list(key: String) = fx.getValue(key).jsonArray.map { it.jsonObject }
    private fun millis(local: String) =
        LocalDateTime.parse(local).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

    @Test fun theFoundLineHasTheFirstWord() {
        for (c in list("line")) {
            val text = c.str("text")!!
            val line = foundLine(text, c.str("query")!!)?.let { text.substring(it) }
            assertEquals(c.str("name"), c.str("expected"), line)
        }
    }

    @Test fun onlyTheFirstBlockWithTheWordHasIt() {
        val blocks = parseMarkdown("# Rates\n\n- one\n- the **tax** line\n\nMore tax\n")
        val item = (blocks[1] as MdBlock.Items).items[1].first()
        assertEquals(item, foundBlock(blocks, "tax rates"))
        assertNull(foundBlock(blocks, "invoice"))
    }

    @Test fun namesTheDayOnlyWhenItIsDeletedByItself() {
        for (c in list("archived")) {
            val archived = Archived(c.str("until")?.let(::millis))
            assertEquals(c.str("name"), c.str("phone"), archivedLine(archived, millis(c.str("now")!!)))
        }
    }
}
