package no.pradhan.agentview.nativeapp.chat.start

import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.NOT_CONNECTED
import no.pradhan.agentview.nativeapp.net.StartHow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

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

    @Test
    fun projectSearchPutsNamesThatStartWithTheWordFirst() {
        val repos = listOf("shop", "old-tile", "tile", "tile-web").map { RepoChoice("/w/$it", it, "~/w") }
        fun found(q: String) = foundRepos(repos, q).map { it.name }
        assertEquals(listOf("tile", "tile-web", "old-tile"), found("Til"))
        assertEquals(listOf("tile-web"), found("web tile"))
        assertEquals(repos.map { it.name }, found(" "))
        assertEquals(emptyList<String>(), found("nothing"))
    }

    @Test
    fun wordsAndChoicesAreThereWhenTheAppStartsAgain() {
        draft.open("/w/shop", null, null)
        draft.type("Fix the late fees")
        draft.attach("[Image: /tmp/a.png]")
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
        draft.attach("[File: /tmp/a.txt]")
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
