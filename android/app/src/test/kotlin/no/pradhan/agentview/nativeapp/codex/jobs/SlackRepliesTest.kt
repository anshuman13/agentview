package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.ActionResult
import no.pradhan.agentview.nativeapp.codex.AssistantRemote
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset

private const val ON =
    """{"config":{"enabled":true,"auto_send":true,"dry_run":true},"mode":"assist","covered":["help"]}"""
private const val OFF = """{"config":{"enabled":false},"mode":"off"}"""

private const val REPLYING =
    """{"config":{"enabled":true,"auto_send":true,"dry_run":false,"away":{"to":"2026-12-28"}},"mode":"away"}"""

private fun at(day: Int, hour: Int, minute: Int = 0) =
    LocalDateTime.of(2026, 12, day, hour, minute).toInstant(ZoneOffset.UTC).toEpochMilli()

private class FakeHub(var body: String) : AssistantRemote {
    override suspend fun askFirst(id: String, text: String) = body
    val patches = mutableListOf<String?>()
    var gate: CompletableDeferred<Unit>? = null

    override suspend fun autopilot(patch: String?): String {
        patches.add(patch)
        val answer = body
        if (patch == null) gate?.await()
        if (answer.isEmpty()) throw ApiError("The hub is off", 502)
        return answer
    }

    override suspend fun leaveReply(id: String) = body
    override suspend fun replyHistory(who: String) = ""
    override suspend fun sendReply(id: String, edited: Boolean, text: String?) = ""
    override suspend fun sendMail(profile: String, id: String, text: String) = ""
    override suspend fun skipAsk(id: String) = Unit
}

private class FakeStops(private val hub: FakeHub, var last: String? = null) : SlackStops {
    val kept = mutableSetOf<String>()
    override fun waits() = kept.toSet()
    override suspend fun stop(key: String): ActionResult {
        val result = stopReplies(hub, false, key)
        if (result is ActionResult.Failed && result.away) kept += key
        return result
    }
    override fun takeBack(key: String) = kept.remove(key)
    override fun last() = last
    override fun remember(body: String) { last = body }
}

@OptIn(ExperimentalCoroutinesApi::class)
class SlackRepliesTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun TestScope.replies(hub: FakeHub, readOnly: Boolean = false, stops: SlackStops = FakeStops(hub)) =
        SlackReplies(hub, Writes(this, { readOnly }, {}), stops)

    @Test fun aStopWaitsWhileMordinIsAwayAndCanBeTakenBack() = runTest {
        val hub = FakeHub("")
        val stops = FakeStops(hub, last = REPLYING)
        val slack = replies(hub, stops = stops)
        slack.load()
        assertEquals(true, slack.state?.replying)
        slack.setAutoSend(false)
        advanceUntilIdle()
        assertEquals(setOf(AUTO_SEND), slack.waits)
        assertEquals(false, shown(slack.state!!.config, slack.waits).autoSend)
        slack.setAutoSend(true)
        advanceUntilIdle()
        assertEquals(emptySet<String>(), slack.waits)
        assertEquals(listOf(null, """{"auto_send":false}"""), hub.patches)
    }

    @Test fun aTryNeverSaysYouAreAwayOrThatSomethingWasSent() {
        val s = parseSlack(REPLYING.replace("\"dry_run\":false", "\"dry_run\":true"))
        assertEquals("Nobody gets a reply yet · Not checked yet", slackLine(s, at(22, 15)))
        assertEquals("Not sent" to BadgeTone.Quiet, askBadge(SlackAsk("a", status = "dry"), emptyList()))
    }

    @Test fun loadingKeepsTheHubsValueAndWritesNothing() = runTest {
        val hub = FakeHub(ON)
        val slack = replies(hub)
        slack.load()
        slack.load()
        assertEquals(true, slack.state?.config?.enabled)
        assertEquals(listOf<String?>(null, null), hub.patches)
    }

    @Test fun aTapSavesOnlyItsOwnKey() = runTest {
        val hub = FakeHub(ON)
        val slack = replies(hub)
        slack.load()
        hub.body = OFF
        slack.setEnabled(false)
        advanceUntilIdle()
        slack.setAutoSend(false)
        advanceUntilIdle()
        assertEquals(listOf(null, """{"enabled":false}""", """{"auto_send":false}"""), hub.patches)
        assertEquals(false, slack.state?.config?.enabled)
    }

    @Test fun aFailedOrRefusedSaveKeepsTheValue() = runTest {
        val hub = FakeHub(ON)
        val slack = replies(hub)
        slack.load()
        hub.body = ""
        slack.setEnabled(false)
        advanceUntilIdle()
        assertEquals(true, slack.state?.config?.enabled)
        assertEquals(false, slack.saving)

        val still = FakeHub(ON)
        val readOnly = replies(still, readOnly = true)
        readOnly.load()
        readOnly.setEnabled(false)
        advanceUntilIdle()
        assertEquals(listOf<String?>(null), still.patches)
        assertEquals(true, readOnly.state?.config?.enabled)
    }

    @Test fun aLoadBesideASaveIsDropped() = runTest {
        val hub = FakeHub(ON)
        val slack = replies(hub)
        slack.load()
        val gate = CompletableDeferred<Unit>()
        hub.gate = gate
        launch { slack.load() }
        testScheduler.runCurrent()
        hub.body = OFF
        slack.setEnabled(false)
        testScheduler.runCurrent()
        gate.complete(Unit)
        advanceUntilIdle()
        assertEquals(false, slack.state?.config?.enabled)
    }

    @Test fun theLineHasTheModeAndTheLastCheck() {
        val now = at(22, 15)
        val on = SlackState(SlackConfig(enabled = true), "assist", scan = SlackCheck(ok = at(22, 14, 20)))
        assertEquals("Drafts only · Checked 14:20", slackLine(on, now))
        assertEquals("Off", slackLine(on.copy(config = SlackConfig()), now))
        assertEquals("Drafts only · Not checked yet", slackLine(on.copy(scan = null), now))
        val failed = SlackCheck(ok = at(22, 14), failed = at(22, 14, 40))
        assertEquals("Drafts only · Check failed 14:40", slackLine(on.copy(scan = failed), now))
        val away = SlackConfig(enabled = true, autoSend = true, away = SlackAway("2026-12-24", "2026-12-28"))
        assertEquals(
            "Drafts only until ${slackWhen(at(24, 12), at(30, 0))} · Checked 14:20",
            slackLine(on.copy(config = away), now)
        )
        assertEquals(
            "Away until ${slackWhen(at(28, 12), at(30, 0))} · Checked 14:20",
            slackLine(on.copy(config = away, mode = "away"), now)
        )
    }

    @Test fun aHeldAskShowsHowItsTaskEnded() {
        fun task(status: String) = Row(
            "items",
            "a",
            WORK,
            f = mapOf("source" to JsonPrimitive("slack"), "status" to JsonPrimitive(status))
        )
        val held = SlackAsk("a", status = "held")
        assertEquals("Held" to BadgeTone.Waiting, askBadge(held, listOf(task("open"))))
        assertEquals("Done" to BadgeTone.Done, askBadge(held, listOf(task("done"))))
        assertEquals("Skipped" to BadgeTone.Quiet, askBadge(held, listOf(task("dismissed"))))
        assertEquals("Sent" to BadgeTone.Done, askBadge(SlackAsk("a", status = "sent"), listOf(task("done"))))
    }
}
