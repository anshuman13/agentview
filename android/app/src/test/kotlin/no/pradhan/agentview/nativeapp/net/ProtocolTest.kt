package no.pradhan.agentview.nativeapp.net

import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    @Test
    fun readsTheFirstPendingRequestOfALiveChat() {
        val live = parseMessage(
            """{"type":"live","chats":[{"id":"a","pending":1,"ask":"Permission: Edit","request":{"id":"p",""" +
                """"kind":"permission","toolName":"Edit","title":"Allow Claude to edit calc.py?",""" +
                """"input":{"file_path":"/x/calc.py"},"canAlwaysAllow":true}},{"id":"b"}]}"""
        ) as ServerMessage.Live
        val p = live.chats[0].asked as Pending.Permission
        assertEquals("Edit", p.toolName)
        assertEquals(null, live.chats[1].asked)
    }

    @Test
    fun appendAddsOnlyTheNewTail() {
        val ev = ChatEvent("e", "assistant", text = "hello", streaming = true)
        assertEquals("hello world", appendTo(ev, 5, " world")?.text)
        assertEquals("hello world", appendTo(ev, 3, "lo world")?.text)
        assertNull(appendTo(ev, 9, "x"))
        assertNull(appendTo(ev, 0, "hel"))
        assertNull(appendTo(ChatEvent("u", "user", text = "a"), 1, "b"))
    }

    @Test
    fun composerCommandsMatchTheWeb() {
        assertEquals("""{"type":"prompt","text":"a \"q\"","id":"i"}""", promptCmd("a \"q\"", false, "i"))
        assertEquals("""{"type":"queue","text":"b","id":"i"}""", promptCmd("b", true, "i"))
        assertEquals("""{"type":"queue","text":"c","id":"i","voice":true}""", promptCmd("c", true, "i", voice = true))
        assertEquals("""{"type":"view","id":"c"}""", viewCmd("c"))
    }

    @Test
    fun sseParserSkipsPingAndJoinsData() {
        val ids = mutableListOf<String>()
        val got = mutableListOf<String>()
        val p = SseParser({ ids += it }, { got += it })
        listOf("event: ping", "data:", "", "id: 7", "data: {\"a\":1}", "", "id: 8", "data: x", "data: y", "").forEach(
            p::line
        )
        assertEquals(listOf("{\"a\":1}", "x\ny"), got)
        assertEquals(listOf("7", "8"), ids)
    }

    @Test
    fun sseParserCommitsAnIdOnlyWhenItsEventCompletes() {
        val ids = mutableListOf<String>()
        val got = mutableListOf<String>()
        val p = SseParser({ ids += it }, { got += it })
        listOf("id: 1", "data: {\"cut\":").forEach(p::line)
        assertEquals(emptyList<String>(), ids)
        val q = SseParser({ ids += it }, { got += it })
        listOf("id: 2", "data: {\"a\":1}", "", "event: tool", "id: 3", "data: x", "").forEach(q::line)
        assertEquals(listOf("2", "3"), ids)
        assertEquals(listOf("{\"a\":1}"), got)
    }

    @Test
    fun backoffStaysWithinTwentyPercentOfEachStep() {
        listOf(1000L, 2000L, 4000L, 8000L, 15000L, 15000L).forEachIndexed { attempt, step ->
            assertEquals(step * 0.8, backoffMs(attempt) { 0.0 }.toDouble(), 1.0)
            assertEquals(step.toDouble(), backoffMs(attempt) { 0.5 }.toDouble(), 1.0)
            assertEquals(step * 1.2, backoffMs(attempt) { 1.0 }.toDouble(), 1.0)
        }
    }

    @Test
    fun parsesInitSessionAndPendingRequests() {
        val m = parseMessage(
            """{"type":"init","state":{"session":{"id":"c1","running":true,"permissionMode":"auto","cwd":"/x",
            "models":[{"value":"opus","displayName":"Opus"}],"commands":[{"name":"compact","description":"d"}],
            "context":1234},
            "events":[],"pending":[
              {"id":"p1","kind":"permission","toolName":"Bash","title":"Run ls","input":{"command":"ls"},
              "canAlwaysAllow":true},
              {"id":"p2","kind":"question","questions":[{"question":"Which?","header":"H","multiSelect":true,
              "options":[{"label":"A","description":"a"},{"label":"B","description":"","preview":"x"}]}]}]}}""",
        ) as ServerMessage.Init
        assertEquals(true, m.session?.running)
        assertEquals("auto", m.session?.permissionMode)
        assertEquals("compact", m.session?.commands?.single()?.name)
        assertEquals(1234L, m.session?.context)
        val perm = m.pending[0] as Pending.Permission
        assertEquals("ls", perm.input.s("command"))
        assertTrue(perm.canAlwaysAllow)
        assertEquals(false, perm.confirmFirst)
        val q = m.pending[1] as Pending.Question
        assertTrue(q.questions.single().multiSelect)
        assertEquals("x", q.questions.single().options[1].preview)
        assertNull(q.questions.single().options[0].preview)
    }

    @Test
    fun parsesWhatCantBeUndone() {
        val m = parseMessage(
            """{"type":"pending","request":{"id":"p1","kind":"permission","toolName":"Bash","title":"List files",
            "input":{"command":"ls; rm a"},"canAlwaysAllow":false,"confirmFirst":true,
            "cantUndo":{"parts":[{"at":4,"text":"rm a"}],"says":"This deletes files."}}}""",
        ) as ServerMessage.PendingAdded
        val danger = (m.request as Pending.Permission).cantUndo
        assertEquals(CantUndo(listOf(DangerPart(4, "rm a")), "This deletes files."), danger)
    }

    @Test
    fun commandsMatchTheWebProtocol() {
        assertEquals("""{"type":"steer","text":"go","id":"i"}""", steerCmd("go", "i"))
        assertEquals("""{"type":"permission","id":"p","allow":true,"always":true}""", permissionCmd("p", true, true))
        assertEquals("""{"type":"permission","id":"p","allow":false}""", permissionCmd("p", false, note = " "))
        val note = permissionCmd("p", false, note = "Use the copy ")
        assertEquals("""{"type":"permission","id":"p","allow":false,"note":"Use the copy"}""", note)
        assertEquals(
            """{"type":"answer","id":"q","answers":{"Which?":"A, B"}}""",
            answerCmd("q", mapOf("Which?" to "A, B"))
        )
        assertEquals("""{"type":"interrupt"}""", interruptCmd())
        assertEquals("""{"type":"set_permission_mode","mode":"plan"}""", setModeCmd("plan"))
        assertEquals("""{"type":"open_session","sessionId":"s"}""", openSessionCmd("s"))
    }
}

class LiveSampleTest {
    @org.junit.Test
    fun parsesRealLiveMessage() {
        val m = parseMessage(
            """{"type":"live","chats":[{"id":"19b","sessionId":"d52","cwd":"/a","title":"T","running":true,""" +
                """"agents":0,"pending":0,"status":"s","lastActive":1794050304965,"mcpFailed":16,""" +
                """"cost":263.5148876000001,"spend":{"today":{"x":1.0},"week":{"x":1.0}},"stalled":false,""" +
                """"last":"It","edits":{"add":44,"del":0}}]}"""
        ) as ServerMessage.Live
        org.junit.Assert.assertEquals(44, m.chats[0].edits?.add)
    }
}
