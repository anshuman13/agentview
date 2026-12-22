package no.pradhan.agentview.nativeapp.chat.outline

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class OutlineLogicTest {
    @Test
    fun buildsTheSharedOutline() {
        for (c in protocolJson.parseToJsonElement(File("../../shared/fixtures/outline.json").readText()).jsonArray) {
            val o = c.jsonObject
            assertEquals(
                o["name"].toString(),
                protocolJson.decodeFromJsonElement(ListSerializer(OutlineRow.serializer()), o.getValue("want")),
                outline(
                    protocolJson.decodeFromJsonElement(ListSerializer(ChatEvent.serializer()), o.getValue("events"))
                )
            )
        }
    }

    @Test
    fun filtersAndSearchesNewestFirst() {
        val rows = listOf(
            OutlineRow("a", text = "Add a theme", outcome = "Added it", files = 2),
            OutlineRow("b", text = "Why is it slow?", outcome = "The store", question = true),
            OutlineRow("c", text = "Fix the store", files = 1)
        )
        val ids = { f: OutlineFilter, q: String -> outlineRows(rows, f, q).map { it.id } }
        assertEquals(listOf("c", "b", "a"), ids(OutlineFilter.All, ""))
        assertEquals(listOf("b"), ids(OutlineFilter.Questions, ""))
        assertEquals(listOf("c", "a"), ids(OutlineFilter.Files, ""))
        assertEquals(listOf("c", "b"), ids(OutlineFilter.All, "STORE"))
    }
}
