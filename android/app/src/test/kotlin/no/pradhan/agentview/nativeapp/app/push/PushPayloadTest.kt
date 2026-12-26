package no.pradhan.agentview.nativeapp.app.push

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.BuildQuestion
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.HOME
import no.pradhan.agentview.nativeapp.app.NoticeAsk
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.hub.isGone
import no.pradhan.agentview.nativeapp.app.listOfRow
import no.pradhan.agentview.nativeapp.app.parseDeepLink
import no.pradhan.agentview.nativeapp.app.placeFor
import no.pradhan.agentview.nativeapp.app.taskOf
import no.pradhan.agentview.nativeapp.codex.CodexState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

private const val MAC = "http://100.64.0.1:7777"
private const val HUB = "http://100.64.0.1:7790"
private val STATE = PushState(hub = HUB, places = listOf(PushPlace(MAC), PushPlace(MORDIN)))
private val ALL = NoticeKind.entries.toSet()

class PushPayloadTest {
    private val cases = Json.parseToJsonElement(File("../../shared/fixtures/push-payload.json").readText()).jsonArray
        .associate { it.jsonObject.getValue("name").jsonPrimitive.content to it.jsonObject.getValue("payload") }

    private fun shared(name: String) = parsePush(cases.getValue(name).toString().toByteArray())!!
    private fun notice(p: PushPayload) = pushNotice(p, STATE)
    private fun mordin(vararg actions: PushAction, target: PushTarget? = null) =
        PushPayload(1, 1000, "T", HUB, actions = actions.toList(), target = target)

    @Test fun theSharedPayloadsBecomeNotices() {
        assertEquals(6, cases.size)
        val done = notice(shared("a finished chat"))
        val texts = done.run { listOf(title, body, sub) }
        assertEquals(listOf("Finished in repo", "All 12 tests pass.", "Fix the tests"), texts)
        assertEquals(listOf(NoticeKind.Finished, "c1", 1000L, MAC), done.run { listOf(kind, chatId, at, origin) })
        assertEquals(DeepLink(chat = "c1", session = "s1", mac = MAC), parseDeepLink(done.link))

        val due = pushNotice(shared("a reminder with actions"), STATE.copy(hub = "http://100.64.0.1:7790"))
        assertEquals(NoticeKind.Approval, due.kind)
        assertEquals(listOf("Done", "Open"), due.calls.map { it.label })
        assertEquals(DeepLink(row = "task:work:t1"), parseDeepLink(due.link))

        val ask = notice(shared("a whole permission request"))
        assertEquals(listOf("Can it run this command?", "ls", "p1"), ask.run { listOf(title, body, permissionId) })
        assertTrue(ask.allow)

        val cut = notice(shared("a request too long for a push keeps only its id"))
        assertEquals("p2", cut.requestId)
        assertEquals(NoticeAsk.None, cut.ask)
        assertFalse(cut.allow)

        val bare = notice(shared("a push with no kind or target, and a broken action"))
        assertEquals(NoticeKind.Finished, bare.kind)
        assertEquals("sessions", parseDeepLink(bare.link)?.view)
    }

    @Test fun whatCannotBeReadIsNoPush() {
        val newer = """{"v":2,"sent":1,"title":"T"}"""
        val untitled = """{"v":1,"sent":1,"title":""}"""
        for (bad in listOf("", "hi", "[]", "{}", newer, untitled)) assertNull(bad, parsePush(bad.toByteArray()))
    }

    private fun opens(target: PushTarget?): DeepLink = parseDeepLink(notice(mordin(target = target)).link)!!
    private fun route(l: DeepLink) = placeFor(l, HOME)?.route

    @Test fun everyTargetOpensItsPlaceAndAGoneOneItsList() {
        val rows = mapOf(
            "task" to listOf("tasks", "tasks"),
            "meeting" to listOf("meeting:work:x", "meetings"),
            "routine" to listOf("job:work:x", "list/jobs")
        )
        for ((type, routes) in rows) {
            val link = opens(PushTarget(type, "x", "work"))
            assertEquals(type, routes, listOf(route(link), route(listOfRow(link.row!!))))
            assertTrue(type, isGone(link.row!!, CodexState(loaded = true)))
        }
        assertEquals("work:x", taskOf(opens(PushTarget("task", "x", "work"))))
        val thread = listOf("mordin", "brief", "new").associateWith { "assistant" }
        val views = mapOf("tasks" to "tasks", "sessions" to "sessions") + thread
        for ((id, to) in views) assertEquals(id, to, route(opens(PushTarget("view", id))))
        assertEquals("assistant", route(opens(null)))
    }

    @Test fun onlyMordinsOwnAddressIsCalled() {
        val foreign = listOf(
            "http://100.64.0.9:7790/a",
            "http://100.64.0.1:7791/a",
            "https://100.64.0.1:7790/a",
            "http://100.64.0.1:7790@evil.example/a"
        ).map { PushAction("http", "Foreign", it, "POST") }
        val own = PushAction("http", "Done", "$HUB/task/done?id=1", "POST")
        val calls = notice(mordin(*foreign.toTypedArray(), own, own.copy(method = "GET"))).calls
        assertEquals(listOf("Done"), calls.map { it.label })
        assertEquals(0, pushNotice(mordin(own), PushState()).calls.size)
    }

    @Test fun aChatOfAnUnknownMacHasNoButtons() {
        val n = pushNotice(shared("a whole permission request"), PushState())
        assertEquals(NoticeAsk.None, n.ask)
        assertTrue(n.run)
        assertNull(parseDeepLink(n.link)?.mac)
    }

    @Test fun aBuildsQuestionHasItsAnswersOnlyWhereTheyReachIt() {
        val push = shared("a build's question with its answers")
        val n = notice(push)
        assertEquals("Pay back shipping when only some items are returned?", n.body)
        assertEquals("Refunds", n.sub)
        assertEquals(listOf("Items only, 80 kr", "With shipping, 129 kr"), n.options)
        assertEquals("r1", n.build?.run)
        assertTrue(pushNotice(push, PushState()).options.isEmpty())
        assertTrue(notice(push.copy(target = PushTarget("chat", ""))).options.isEmpty())
        val cut = notice(push.copy(question = BuildQuestion(task = 3)))
        assertEquals("Task 3: Pay back shipping when only some items are returned?", cut.body)
        assertNull(cut.build)
    }

    private val chat = PushTarget("chat", "c1")
    private val done = PushPayload(1, 1000, "T", MAC, kind = "finished", target = chat, sessionId = "s1")
    private fun shows(
        p: PushPayload,
        on: Set<NoticeKind> = ALL,
        muted: Set<String> = emptySet(),
        front: Boolean = false
    ) = pushShows(p, on, muted, front)

    @Test fun switchesMutedChatsRunsAndTheScreenKeepAPushAway() {
        assertTrue(shows(done))
        assertFalse(shows(done, on = ALL - NoticeKind.Finished))
        assertTrue(shows(done.copy(kind = "failed"), on = ALL - NoticeKind.Finished))

        assertFalse(shows(done, muted = setOf("s1")))
        assertFalse(shows(done.copy(kind = "needs"), muted = setOf("s1")))
        assertFalse(shows(done.copy(kind = "failed"), muted = setOf("s1")))
        assertFalse(shows(done.copy(kind = "failed", run = "r1"), muted = setOf("s1")))
        assertFalse(shows(done.copy(kind = "needs", run = "r1"), muted = setOf("s1")))

        assertFalse(shows(done.copy(inRun = true)))
        assertTrue(shows(done.copy(inRun = true, kind = "failed")))
        assertTrue(shows(done.copy(run = "r1")))

        assertFalse(shows(done.copy(kind = "needs"), front = true))
        assertTrue(shows(mordin(target = PushTarget("view", "mordin")), front = true))
    }
}
