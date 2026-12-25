package no.pradhan.agentview.nativeapp.sessions

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// shared/fixtures/chat-list.json, which the desktop suite also runs. A chat with a count stands for that many: w1, w2
// and so on, each used a little later than the one before.
class ChatListTest {
    private val file = Json.parseToJsonElement(File("../../shared/fixtures/chat-list.json").readText()).jsonObject

    private fun cases(part: String): List<JsonObject> {
        val cases = file.getValue(part).jsonArray.map { it.jsonObject }
        assertTrue(cases.isNotEmpty())
        return cases
    }

    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content

    private fun JsonObject.flag(key: String) = getValue(key).jsonPrimitive.boolean

    private fun JsonObject.texts(key: String) = getValue(key).jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.chats(): List<LiveChat> = getValue("chats").jsonArray.map { it.jsonObject }.flatMap { c ->
        val n = c["count"]?.jsonPrimitive?.int
        if (n == null) {
            listOf(c)
        } else {
            val at = c.getValue("lastActive").jsonPrimitive.long
            (1..n).map { i ->
                JsonObject(c + ("id" to JsonPrimitive(c.text("id") + i)) + ("lastActive" to JsonPrimitive(at + i)))
            }
        }
    }.map { protocolJson.decodeFromJsonElement<LiveChat>(it).copy(cwd = "/w/shop") }

    @Test fun theMenuOfAChat() {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/chat-menu.json").readText()).jsonArray
        for (c in cases.map { it.jsonObject }) {
            val chat = c.getValue("chat").jsonObject
            val acts = chatMenu("pinned" in chat, "muted" in chat)
            assertEquals(c.text("name"), c.texts("items"), acts.map { it.label })
            val off = acts.filterNot { it.works("busy" in chat, "build" in chat) }
            assertEquals(c.text("name"), c.texts("off"), off.map { it.label })
        }
    }

    @Test fun aProjectShowsFiveChats() {
        for (c in cases("projects")) {
            val pinned = c.getValue("chats").jsonArray.map { it.jsonObject }
                .filter { "pinned" in it }.map { it.text("id") }
            val chats = c.chats().map { chat ->
                val pin = pinned.any { chat.id.startsWith(it) }
                SessionEntry(chat, true, chat.needsState(), null, false, chat.cwd, pin)
            }
            val short = projectRows(chats)
            assertEquals(c.text("name"), c.texts("rows"), short.rows.map { it.chat.id })
            assertEquals(c.text("name"), c.flag("more"), short.more)
        }
    }

    @Test fun whatNeedsYouIsFirst() {
        for (c in cases("needs")) {
            val needs = chatList(sessionGroups(c.chats(), Workspace()), 0).needs
            assertEquals(c.text("name"), c.texts("rows"), needs.rows.map { it.chat.id })
            assertEquals(c.text("name"), c.flag("more"), needs.more)
        }
    }
}
