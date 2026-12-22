package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.chat.ChatStore
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.listensOn
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ServerMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CodexAskTest {
    private fun init(chat: String) = ServerMessage.Init(chat, listOf(ChatEvent("e", "assistant", text = "x")), 0)

    @Test
    fun newChatInitIsAdoptedWhenExpected() {
        val s = ChatStore()
        s.show("a")
        s.handle(init("a"))
        s.expectSwitch()
        s.handle(init("b"))
        assertEquals("b", s.wanted)
        assertEquals("b", s.state.value.shownId)
        assertEquals(true, s.state.value.settled)
        s.handle(init("a"))
        assertEquals("b", s.state.value.shownId)
    }

    @Test
    fun strayInitIsDroppedWithoutASwitch() {
        val s = ChatStore()
        s.show("a")
        s.handle(init("b"))
        assertEquals("a", s.wanted)
        assertEquals(false, s.state.value.settled)
    }

    @Test
    fun cancelledSwitchDropsTheLateInit() {
        val s = ChatStore()
        s.show("a")
        s.expectSwitch()
        s.cancelSwitch()
        s.handle(init("b"))
        assertEquals("a", s.wanted)
    }

    @Test
    fun dictationInsertsAtTheCaretAndReplacesItsPartial() {
        val d = Dictation()
        assertEquals("hello wor" to 9, d.apply("hello ", 6, "wor", false))
        assertEquals("hello world" to 11, d.apply("hello wor", 9, "world", true))
        assertEquals("a b" to 3, d.apply("a", 1, "b", true))
    }

    @Test
    fun dictationLeavesAnEditedFieldAlone() {
        val d = Dictation()
        d.apply("", 0, "hel", false)
        assertNull(d.apply("hel!", 4, "hello", false))
        assertNull(d.apply("hel!", 4, "hello", true))
        assertEquals("hel! next" to 9, d.apply("hel!", 4, "next", true))
    }

    @Test
    fun cancelTakesOutOnlyWhatWasDictated() {
        val d = Dictation()
        d.begin("see  now")
        d.apply("see  now", 4, "the fi", false)
        val one = d.apply("see the fi now", 10, "the file", true)!!
        assertEquals("see the file now", one.first)
        val two = d.apply(one.first, one.second, "today", true)!!
        assertEquals("see the file today now", two.first)
        assertEquals("see  now" to 4, d.undo(two.first, two.second))
    }

    @Test
    fun cancelKeepsWhatWasTypedMeanwhile() {
        val d = Dictation()
        d.begin("")
        d.apply("", 0, "fix the list", true)
        d.typed("fix the long list", 13)
        d.typed("Hi fix the long list", 3)
        d.apply("Hi fix the long list", 20, "please", false)
        assertEquals("Hi long " to 8, d.undo("Hi fix the long list please", 27))
        d.apply("Hi long ", 8, "row", true)
        assertEquals("Hi long " to 8, d.undo("Hi long row", 11))
    }

    @Test
    fun dictationGoesOnAfterAPauseButNotForever() {
        assertTrue(listensOn(now = 20_000, endsAt = 600_000, wordsAt = 5_000, listenedAt = 10_000))
        assertFalse(listensOn(now = 700_000, endsAt = 600_000, wordsAt = 690_000, listenedAt = 690_000))
        assertFalse(listensOn(now = 70_000, endsAt = 600_000, wordsAt = 5_000, listenedAt = 60_000))
        assertFalse(listensOn(now = 20_000, endsAt = 600_000, wordsAt = 5_000, listenedAt = 19_900))
    }
}
