package no.pradhan.agentview.nativeapp.sessions.all

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.chat.MessageHit
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.sessions.ChatState
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.groupChats
import no.pradhan.agentview.nativeapp.sessions.sessionGroups
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

// The cases in shared/fixtures/all-chats.json also run in the desktop app.
class AllChatsLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/all-chats.json").readText()).jsonObject
    private fun JsonObject.str(key: String) = get(key)?.jsonPrimitive?.contentOrNull
    private fun JsonObject.texts(key: String) = getValue(key).jsonArray.map { it.jsonPrimitive.content }
    private fun JsonObject.list(key: String) = getValue(key).jsonArray.map { it.jsonObject }
    private fun millis(local: String?) =
        LocalDateTime.parse(local).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

    @Test fun groupsByTimeAsOnTheMac() {
        for (c in fx.list("groups")) {
            val got = timeGroups(c.texts("chats").map(::millis), millis(c.str("now"))) { it }
            val expected = c.list("expected").map {
                val open = it.getValue("open").jsonPrimitive.boolean
                Triple(it.str("label"), open, it.getValue("rows").jsonPrimitive.int)
            }
            assertEquals(c.str("name"), expected, got.map { Triple(it.label, it.open, it.rows.size) })
        }
        for (c in fx.list("used")) {
            assertEquals(c.str("expected"), usedAt(millis(c.str("at")), millis(c.str("now"))))
        }
    }

    @Test fun findsByFilterNameAndWhatWasSaid() {
        val all = fx.getValue("found").jsonObject
        val states = mapOf("needs" to ChatState.Needs, "running" to ChatState.Running, "failed" to ChatState.Failed)
        val chats = all.list("chats").map {
            val archived = it["archived"]?.jsonPrimitive?.booleanOrNull == true
            val at = it.getValue("at").jsonPrimitive.long
            AnyChat(it.str("id")!!, it.str("title")!!, at, states[it.str("state")], archived)
        }
        val hits = all.list("hits").map {
            MessageHit(it.str("sessionId")!!, "", it.str("text")!!, parentId = it.str("parentId"))
        }
        for (c in all.list("cases")) {
            val filter = Filter.entries.first { it.label == c.str("filter") }
            val said = if (c["hits"]?.jsonPrimitive?.booleanOrNull == false) emptyList() else hits
            val got = found(chats, said, c.str("query")!!, filter)
                .map { r -> r.hit?.let { "${r.id}: ${it.text}" } ?: r.id }
            assertEquals(c.str("name"), c.texts("expected"), got)
        }
    }

    @Test fun theFoundWordsStandAtTheStartOfTheLine() {
        val text = "…shows a week with free and full days, and two tax rates can wait until later"
        assertEquals("…days, and two tax rates can wait until later", hitLine(text, "two tax rates"))
        assertEquals("…days, and two tax rates can wait until later", hitLine(text, "rates two"))
        assertEquals("Two tax rates can wait", hitLine("Two tax rates can wait", "tax"))
        assertEquals("Nothing of it", hitLine("Nothing of it", "tax"))
    }

    @Test fun theQuestionNamesTheChatsWithUnmergedWork() {
        for (c in fx.list("question")) {
            val got = deleteQuestion(c.getValue("count").jsonPrimitive.intOrNull, c.texts("unmerged"))
            assertEquals(c.str("name"), DeleteQuestion(c.str("title")!!, c.str("text")!!), got)
        }
    }

    // The lists fold a build into the chat that started it.
    @Test fun aBuildHasItsOwnRow() {
        val saved = groupChats(
            listOf(SavedSession("chat", "Chat", "/w"), SavedSession("build", "Build", "/w", spawnedBy = "chat"))
        )
        val open = LiveChat("live", title = "New", cwd = "/w")
        val every = everyChat(sessionGroups(listOf(open), Workspace(saved = saved)), emptyList())
        assertEquals(setOf("live", "chat", "build"), every.map { it.id }.toSet())
    }
}
