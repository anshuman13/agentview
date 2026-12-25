package no.pradhan.agentview.nativeapp.codex

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import no.pradhan.agentview.nativeapp.codex.meetings.cadenceOf
import no.pradhan.agentview.nativeapp.codex.meetings.encodeResolved
import no.pradhan.agentview.nativeapp.codex.meetings.nextInSeries
import no.pradhan.agentview.nativeapp.codex.meetings.openAcrossSeries
import no.pradhan.agentview.nativeapp.codex.meetings.openQuestions
import no.pradhan.agentview.nativeapp.codex.meetings.parseResolved
import no.pradhan.agentview.nativeapp.codex.meetings.parseSeriesKey
import no.pradhan.agentview.nativeapp.codex.meetings.seriesKeyOf
import no.pradhan.agentview.nativeapp.codex.meetings.seriesMeetings
import no.pradhan.agentview.nativeapp.codex.meetings.seriesPeople
import no.pradhan.agentview.nativeapp.codex.meetings.summaryLines
import no.pradhan.agentview.nativeapp.codex.meetings.visibleQuestions
import no.pradhan.agentview.nativeapp.codex.meetings.withResolved
import no.pradhan.agentview.nativeapp.codex.overview.DEFAULT_RECIPES
import no.pradhan.agentview.nativeapp.codex.overview.matchRecipes
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceOf
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.Writes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlin.coroutines.EmptyCoroutineContext

private fun at(d: Int, h: Int, mi: Int = 0, m: Int = 11) = ZonedDateTime.of(
    2026,
    m,
    d,
    h,
    mi,
    0,
    0,
    ZoneId.of("UTC")
).toInstant().toEpochMilli()

private fun r(table: String, id: String, profile: String = WORK, vararg v: Pair<String, Any?>): Row {
    val f = SYNCED_FIELDS.getValue(table).associateWith { JsonNull as JsonElement }.toMutableMap()
    for ((k, x) in v) f[k] = toJson(x)
    return Row(table, id, profile, updatedAt = NOW - 1000, f = f)
}

private fun ask(id: String, draft: String? = "ok", vararg v: Pair<String, Any?>) = item(
    id,
    "suggested",
    null,
    WORK,
    "source" to "slack",
    "draft" to draft,
    "people" to "Ada Lovelace",
    *v
)

private fun mtg(id: String, title: String, start: Long, vararg v: Pair<String, Any?>) = r(
    "meetings",
    id,
    WORK,
    "title" to title,
    "starts_at" to start,
    "ends_at" to start + 3_600_000,
    *v
)

private fun store(
    scope: TestScope,
    writable: () -> Boolean = {
        true
    },
    notices: MutableList<String> = mutableListOf()
) = CodexStore(
    scope,
    { _, _ -> "{}" },
    { "{}" },
    writable,
    { notices.add(it) },
    { 5000L },
    EmptyCoroutineContext
)

internal class FakeRemote : AssistantRemote {
    val calls = mutableListOf<String>()
    var reply = """{"status":"sent","url":null}"""
    var fail: String? = null
    var code = 0
    override suspend fun autopilot(patch: String?): String = "{}"
    override suspend fun leaveReply(id: String): String = "{}"
    override suspend fun replyHistory(who: String): String {
        calls.add(
            "history:$who"
        )
        return """{"replies":[{"at":1000,"line":"hi"}]}"""
    }
    override suspend fun sendReply(id: String, edited: Boolean, text: String?): String {
        calls.add(
            "send:$id:$edited:$text"
        )
        fail?.let { throw ApiError(it) }
        return reply
    }
    override suspend fun sendMail(profile: String, id: String, text: String): String {
        calls.add("mail:$profile:$id:$text")
        fail?.let { throw ApiError(it, code) }
        return reply
    }
    var asks: () -> String = { """{"status":"asked"}""" }
    override suspend fun askFirst(id: String, text: String): String {
        val answer = asks()
        calls.add("ask:$id:$text")
        return answer
    }
    override suspend fun skipAsk(id: String) { calls.add("skip:$id") }
}

@OptIn(ExperimentalCoroutinesApi::class)
class CodexGapsTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    // Up next's confirmed Send passes the ask's own draft, unedited, and posts it once.
    @Test fun aConfirmedUpNextSendPostsTheDraftOnce() = runTest {
        val remote = FakeRemote()
        val snacks = mutableListOf<String>()
        val ops = ReplyOps(remote, Writes(this, { false }, {}), store(this), { t, _ -> snacks.add(t) })
        val row = ask("a", "Sure, here it is")
        ops.send(row, row.draft ?: "", false)
        advanceUntilIdle()
        assertEquals(listOf("send:a:false:Sure, here it is"), remote.calls)
        assertEquals(listOf("Reply sent"), snacks)
    }

    @Test fun seriesGroupsRecurringMeetingsAndFindsTheNextOne() {
        val a = mtg("cal:a", "Sync #1", at(25, 9, 0, 10), "people" to """["x@o.com","y@o.com"]""")
        val b = mtg("cal:b", "Sync #2", at(1, 9), "people" to """["x@o.com","y@o.com"]""")
        val c = mtg("cal:c", "Sync #3", at(14, 9), "people" to """["x@o.com"]""")
        val other = mtg("cal:o", "Other", at(3, 9))
        val all = listOf(a, b, c, other)
        val (profile, title) = parseSeriesKey(seriesKeyOf(a))
        assertEquals(WORK to "sync", profile to title)
        assertEquals(listOf("cal:b", "cal:a"), seriesMeetings(all, profile, title, NOW).map { it.id })
        assertEquals("cal:c", nextInSeries(all, profile, title, NOW)?.id)
        assertEquals("Weekly", cadenceOf(listOf(b, a)))
        assertNull(cadenceOf(listOf(a)))
        assertEquals(listOf("x@o.com", "y@o.com"), seriesPeople(listOf(b, a)))
        val open =
            openAcrossSeries(
                listOf(
                    item("t1", "open", null, WORK, "meeting_id" to "cal:b"),
                    item("t2", "open", null, WORK, "meeting_id" to "cal:a"),
                    item("t3", "done", null, WORK, "meeting_id" to "cal:a")
                ),
                listOf(b, a)
            )
        assertEquals(listOf("t2", "t1"), open.map { it.second.id })
    }

    @Test fun openQuestionsComeFromSummariesAndNotesAndResolveForGood() {
        val m1 =
            mtg(
                "cal:1",
                "A",
                at(2, 9),
                "summary" to "We met. Who owns billing? Fine.\n## Questions\n- When is launch\n- [x] ok",
                "notes" to "- Who owns billing?"
            )
        val m2 = mtg("cal:2", "B", at(5, 9), "summary" to "Who owns billing?")
        val future = mtg("cal:3", "C", at(20, 9), "summary" to "Why later?")
        val qs = openQuestions(listOf(m1, m2, future), NOW)
        assertEquals(listOf("Who owns billing?", "When is launch", "[x] ok"), qs.map { it.text })
        assertEquals("cal:2", qs[0].meeting.id)
        val next = withResolved(listOf("work:gone?"), qs[0], listOf(m1, m2, future), NOW)
        assertEquals(listOf("work:who owns billing?"), next)
        assertEquals(listOf("When is launch", "[x] ok"), visibleQuestions(qs, next).map { it.text })
        assertEquals(next, parseResolved(encodeResolved(next)))
        assertEquals(listOf("A line", "Two"), summaryLines("- A line\n\n**Two**"))
    }

    @Test fun pinsAreNotesOfTheMeetingAndUnpinRemovesThem() = runTest {
        val m = mtg("cal:1", "1:1", at(9, 9), "people" to """["Ada Lovelace"]""")
        assertEquals("Ada", firstName("Ada Lovelace"))

        val snacks = mutableListOf<String>()
        val notices = mutableListOf<String>()
        var writable = true
        val st = store(this, { writable }, notices)
        val acts = PinActions(st, { t, _ -> snacks.add(t) })
        assertTrue(acts.pin("Decision: ship it", m))
        val pin = pinsOf(st.state.value.items, listOf(m)).single()
        assertEquals("Decision: ship it", pin.text)
        assertEquals("note", pin.status)
        acts.unpin(pin)
        assertTrue(pinsOf(st.state.value.items, listOf(m)).isEmpty())
        assertEquals(listOf("Pinned", "Unpinned"), snacks)
        writable = false
        assertFalse(acts.pin("x", m))
        assertEquals(1, notices.size)
    }

    @Test fun recipesMatchOnlyAfterASlash() {
        assertTrue(matchRecipes(DEFAULT_RECIPES, "plain").isEmpty())
        assertEquals(3, matchRecipes(DEFAULT_RECIPES, "/").size)
        assertEquals(listOf("decisions"), matchRecipes(DEFAULT_RECIPES, "/open dec").map { it.id })
        assertEquals(listOf("week"), matchRecipes(DEFAULT_RECIPES, "/WEEK").map { it.id })
    }
}
