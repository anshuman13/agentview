package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.chat.ChatStore
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ServerMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
}
