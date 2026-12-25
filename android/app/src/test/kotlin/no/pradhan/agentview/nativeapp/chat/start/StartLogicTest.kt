package no.pradhan.agentview.nativeapp.chat.start

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.NOT_CONNECTED
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.StartHow
import no.pradhan.agentview.nativeapp.net.Worktree
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.Workspace
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class StartLogicTest {
    private class Kept : KeyValue {
        val map = mutableMapOf<String, String?>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String?) {
            map[key] = value
        }
    }

    private val kv = Kept()
    private val draft = NewChatDraft(kv)

    // shared/fixtures/project-list.json has 40 projects; the desktop app runs the same cases.
    @Test
    fun findsAProjectAsTheSharedCases() {
        val all = Json.parseToJsonElement(File("../../shared/fixtures/project-list.json").readText()).jsonObject
        fun <T> rows(k: String, of: KSerializer<T>) =
            protocolJson.decodeFromJsonElement(ListSerializer(of), all.getValue(k))
        val ws = Workspace(
            rows("repos", Repo.serializer()),
            rows("trees", Worktree.serializer()),
            rows("chats", SavedSession.serializer())
        )
        fun found(q: String) = foundProjects(projectsByUse(emptyList(), ws), q).map { it.name }
        for (c in all.getValue("cases").jsonArray.map { it.jsonObject }) {
            val expected = c.getValue("expected").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c["name"].toString(), expected, found(c.getValue("query").jsonPrimitive.content))
        }
        val letters = all.getValue("letters").jsonObject
        assertEquals(ws.repos.map { it.name }.toSet(), letters.keys)
        for ((name, three) in letters) assertEquals(name, found(three.jsonPrimitive.content).first())
    }

    @Test
    fun wordsAndChoicesAreThereWhenTheAppStartsAgain() {
        draft.open("/w/shop", null, null)
        draft.type("Fix the late fees")
        draft.files(listOf("[Image: /tmp/a.png]"))
        draft.choose(StartHow(start = "plan"))
        draft.choose(permitted(PERMISSIONS.first()))
        val again = NewChatDraft(kv)
        again.open(null, "/w/other", null)
        val f = again.state.value
        assertEquals("/w/shop", f.cwd)
        assertEquals("Fix the late fees [Image: /tmp/a.png]", f.words)
        assertEquals(StartHow(start = "plan", mode = "default", review = false), f.picked)
    }

    @Test
    fun nothingStartsWithoutWordsOrTwice() {
        draft.open("/w/shop", null, null)
        assertNull(draft.start())
        draft.type("  \n")
        draft.files(listOf("[File: /tmp/a.txt]"))
        assertNull(draft.start())
        assertNull(draft.starting.value)
        draft.type("Read it")
        assertEquals("Read it [File: /tmp/a.txt]", draft.start()?.words)
        assertNull(draft.start())
    }

    @Test
    fun aFailedStartKeepsEverythingAndTheSameWordsGoWithTheSameId() {
        draft.open("/w/shop", null, null)
        draft.type("Fix the late fees")
        draft.choose(StartHow(place = "copy"))
        val first = draft.start()!!
        draft.failed(NOT_CONNECTED)
        val f = draft.state.value
        assertEquals("Mekk can’t be reached", f.failed)
        assertEquals("Fix the late fees", f.text)
        assertEquals(StartHow(place = "copy"), f.picked)
        assertEquals(first.id, draft.start()?.id)
        draft.failed("The folder is gone.")
        assertEquals("The folder is gone", draft.state.value.failed)
        draft.type("Fix the early fees")
        assertNotEquals(first.id, draft.start()?.id)
    }

    @Test
    fun filesAddedWhileItStartsGoAlongOrStay() {
        draft.open("/w/shop", null, null)
        draft.type("Fix it")
        draft.files(listOf("[File: /a.txt]"))
        draft.start()
        draft.added.value = listOf("[File: /b.txt]")
        draft.failed(NOT_CONNECTED)
        assertEquals(listOf("[File: /a.txt]", "[File: /b.txt]"), draft.state.value.marks)
        draft.start()
        assertEquals(emptyList<String>(), draft.added.value)
        draft.added.value = listOf("[File: /c.txt]")
        assertEquals("[File: /c.txt]", draft.opened().typed.trim())
    }

    @Test
    fun givenTextFollowsTheProjectUntilYouType() {
        val text = { cwd: String? -> "Task in $cwd" }
        draft.open("/a", null, text)
        draft.pick("/b")
        assertEquals("Task in /b", draft.state.value.text)
        draft.type("Task in /b, today")
        draft.pick("/a")
        assertEquals("Task in /b, today", draft.state.value.text)
    }
}
