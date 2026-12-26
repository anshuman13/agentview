package no.pradhan.agentview.nativeapp.codex

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.plan.DayPlan
import no.pradhan.agentview.nativeapp.codex.plan.On
import no.pradhan.agentview.nativeapp.codex.plan.Slot
import no.pradhan.agentview.nativeapp.codex.tasks.OldAnswer
import no.pradhan.agentview.nativeapp.codex.tasks.Shift
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

private fun change(id: String, title: String, status: String, t: Long, version: Int, table: String = "items") =
    """{"table":"$table","id":"$id","profile":"work","deleted":false,"updated_at":$t,"version":$version,""" +
        """"fields":{"title":"$title","status":"$status","at":null},"field_times":{"title":$t,"status":$t,"at":$t}}"""

private fun reply(version: Int, vararg changes: String, more: Boolean = false, rejected: String = "[]") =
    """{"version":$version,"hasMore":$more,"rejected":$rejected,"changes":[${changes.joinToString(",")}]}"""

@OptIn(ExperimentalCoroutinesApi::class)
class CodexStoreTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    class Fake(var pulls: MutableList<String>, var pushes: MutableList<String> = mutableListOf()) {
        val pulled = mutableListOf<Pair<Long, Boolean>>()
        var pushReply = reply(9)
        var down = false
    }

    private fun store(
        scope: CoroutineScope,
        fake: Fake,
        writable: () -> Boolean = {
            true
        },
        notices: MutableList<String> = mutableListOf(),
        cache: File? = null,
        clock: Long = 5000L
    ) = CodexStore(
        scope,
        { since, full ->
            if (fake.down) throw IOException("offline")
            fake.pulled.add(since to full)
            fake.pulls.removeAt(0)
        },
        { body ->
            if (fake.down) throw IOException("offline")
            fake.pushes.add(body)
            fake.pushReply
        },
        writable,
        { notices.add(it) },
        { clock },
        EmptyCoroutineContext,
        cache,
    )

    @Test fun pullsEveryPageAndKeepsOnlyTheSyncedTables() = runTest {
        val fake = Fake(
            mutableListOf(
                reply(
                    5,
                    change("a", "one", "open", 100, 1),
                    change("x", "wiki", "live", 100, 1, "people"),
                    more = true
                ),
                reply(7, change("b", "two", "done", 200, 2), change("m", "Standup", "live", 100, 1, "meetings")),
            )
        )
        val s = store(this, fake)
        s.sync()
        assertEquals(listOf(0L to true, 5L to false), fake.pulled)
        val st = s.state.value
        assertEquals(listOf("one", "two"), st.items.map { it.title })
        assertEquals(1, st.meetings.size)
        assertTrue(st.loaded)
        assertNull(st.error)
    }

    @Test fun anEditIsPushedOnceAndThenClean() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1))))
        val s = store(this, fake)
        s.sync()
        assertTrue(s.update(s.state.value.items[0], mapOf("status" to "done")))
        assertEquals("done", s.state.value.items[0].status)
        assertEquals(1, s.state.value.pending)
        advanceUntilIdle()
        assertEquals(1, fake.pushes.size)
        val sent = protocolJson.parseToJsonElement(fake.pushes[0]).jsonObject
        val c = sent["changes"]!!.jsonArray[0].jsonObject
        assertEquals("a", c["id"]!!.jsonPrimitive.content)
        assertEquals("done", c["fields"]!!.jsonObject["status"]!!.jsonPrimitive.content)
        assertEquals("5000", c["field_times"]!!.jsonObject["status"]!!.jsonPrimitive.content)
        assertEquals(0, s.state.value.pending)
    }

    @Test fun aRejectedChangeStaysQueuedAndShowsTheError() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1))))
        val s = store(this, fake)
        s.sync()
        s.update(s.state.value.items[0], mapOf("title" to "new"))
        fake.pushReply = reply(6, rejected = """[{"table":"items","id":"a","reason":"bad"}]""")
        advanceUntilIdle()
        assertEquals(1, s.state.value.pending)
        assertEquals("1 change rejected: bad", s.state.value.error)
    }

    @Test fun aRowIsParkedOnItsThirdRejectAndEditingSendsItAgain() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1)), reply(9), reply(9)))
        val notices = mutableListOf<String>()
        val s = store(this, fake, notices = notices)
        s.sync()
        s.update(s.state.value.items[0], mapOf("title" to "new"))
        fake.pushReply = reply(6, rejected = """[{"table":"items","id":"a","reason":"bad"}]""")
        advanceUntilIdle()
        s.sync()
        assertEquals("1 change rejected: bad", s.state.value.error)
        assertEquals(emptyList<String>(), notices)
        s.sync()
        assertEquals(3, fake.pushes.size)
        assertEquals(listOf("1 change not synced, edit it to retry"), notices)
        assertNull(s.state.value.error)
        s.sync()
        assertEquals(3, fake.pushes.size)
        assertEquals(1, notices.size)
        assertEquals(1, s.state.value.pending)
        s.update(s.state.value.items[0], mapOf("title" to "newer"))
        advanceUntilIdle()
        assertEquals(4, fake.pushes.size)
    }

    @Test fun theErrorNamesOnlyTheRowsNotParked() = runTest {
        val fake =
            Fake(
                mutableListOf(
                    reply(5, change("a", "one", "open", 100, 1), change("b", "two", "open", 100, 1)),
                    reply(9)
                )
            )
        val notices = mutableListOf<String>()
        val s = store(this, fake, notices = notices)
        s.sync()
        s.update(s.state.value.items[0], mapOf("title" to "x"))
        fake.pushReply = reply(6, rejected = """[{"table":"items","id":"a","reason":"no a"}]""")
        advanceUntilIdle()
        s.sync()
        s.update(s.state.value.items[1], mapOf("title" to "y"))
        fake.pushReply = reply(
            6,
            rejected = """[{"table":"items","id":"a","reason":"no a"},{"table":"items","id":"b","reason":"no b"}]"""
        )
        advanceUntilIdle()
        assertEquals(listOf("1 change not synced, edit it to retry"), notices)
        assertEquals("1 change rejected: no b", s.state.value.error)
    }

    @Test fun readOnlyBlocksEveryWrite() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1))))
        val notices = mutableListOf<String>()
        val s = store(this, fake, { false }, notices)
        s.sync()
        val row = s.state.value.items[0]
        assertFalse(s.update(row, mapOf("status" to "done")))
        assertNull(s.capture("new", "open", WORK))
        assertFalse(s.move(row, PERSONAL))
        advanceUntilIdle()
        assertEquals("open", s.state.value.items[0].status)
        assertEquals(1, s.state.value.items.size)
        assertTrue(fake.pushes.isEmpty())
        assertEquals(listOf(READ_ONLY_NOTICE, READ_ONLY_NOTICE, READ_ONLY_NOTICE), notices)
    }

    @Test fun aFailedPullKeepsTheRowsAndReportsTheError() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1)), "not json"))
        val s = store(this, fake)
        s.sync()
        s.sync()
        assertEquals(1, s.state.value.items.size)
        assertNotNull(s.state.value.error)
    }

    private fun flaky(scope: TestScope, pull: suspend () -> String) =
        CodexStore(scope, { _, _ -> pull() }, { reply(9) }, { true }, {}, { 5000L }, EmptyCoroutineContext, null)

    @Test fun anUnreachableHubIsRetriedInsideOneSyncThatAnotherSyncWakes() = runTest {
        var calls = 0
        val s = flaky(this) {
            if (++calls < 3) {
                throw ApiError(
                    "Assistant hub unreachable",
                    502
                )
            } else {
                reply(5, change("a", "one", "open", 100, 1))
            }
        }
        launch { s.sync() }
        runCurrent()
        assertEquals(1, calls)
        assertTrue(s.state.value.reconnecting)
        assertNull(s.state.value.error)
        s.sync()
        runCurrent()
        assertEquals(2, calls)
        advanceUntilIdle()
        assertEquals(3, calls)
        assertFalse(s.state.value.reconnecting)
        assertNull(s.state.value.error)
        assertEquals(1, s.state.value.items.size)
    }

    // The last sync got through, and then the connection was lost.
    @Test fun aSaveAsksWhetherTheHubAnswersNow() = runTest {
        val fake = Fake(MutableList(5) { reply(5) })
        val s = store(this, fake)
        s.sync()
        assertTrue(s.answers())
        fake.down = true
        assertTrue(s.state.value.reached)
        assertFalse(s.answers())
        // Retry waits for it to come back.
        val again = async { s.answers() }
        runCurrent()
        fake.down = false
        assertTrue(again.await())
    }

    @Test fun aNewTaskSaysItWaitsBeforeTheSyncGivesUp() = runTest {
        val down = { throw ApiError("Assistant hub unreachable", 502) }
        val s = CodexStore(this, { _, _ -> down() }, { down() }, { true }, {}, { 5000L }, EmptyCoroutineContext, null)
        s.capture("Call the bank", "open", "work")
        launch { s.sync() }
        runCurrent()
        assertNull(s.state.value.error)
        assertTrue(newTaskWaits(s.state.value.copy(loaded = true)))
        coroutineContext.cancelChildren()
    }

    @Test fun aSyncCancelledDuringTheRetryWaitLeavesTheNextSyncFree() = runTest {
        var calls = 0
        val s = flaky(this) {
            if (++calls < 2) {
                throw ApiError(
                    "Assistant hub unreachable",
                    502
                )
            } else {
                reply(5, change("a", "one", "open", 100, 1))
            }
        }
        val job = launch { s.sync() }
        runCurrent()
        assertTrue(s.state.value.reconnecting)
        job.cancel()
        runCurrent()
        assertFalse(s.state.value.reconnecting)
        s.sync()
        assertEquals(2, calls)
        assertEquals(1, s.state.value.items.size)
    }

    @Test fun aSyncStartedDuringAnAttemptRunsOnceMoreInsteadOfItsOwnLoop() = runTest {
        var calls = 0
        val gate = CompletableDeferred<Unit>()
        val s = flaky(this) {
            if (++calls == 1) {
                gate.await()
                throw ApiError("Assistant hub unreachable", 502)
            } else {
                reply(5, change("a", "one", "open", 100, 1))
            }
        }
        launch { s.sync() }
        runCurrent()
        launch { s.sync() }
        runCurrent()
        assertEquals(1, calls)
        gate.complete(Unit)
        advanceUntilIdle()
        assertEquals(2, calls)
        assertFalse(s.state.value.reconnecting)
        assertEquals(1, s.state.value.items.size)
    }

    @Test fun parkedRowsDoNotStopTheCacheBeingWritten() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1))))
        // The scope ends when the edit is on disk.
        coroutineScope {
            val s = store(this, fake, cache = file)
            s.sync()
            s.update(s.state.value.items[0], mapOf("title" to "new"))
            fake.pushReply = reply(6, rejected = """[{"table":"items","id":"a","reason":"bad"}]""")
            testScheduler.advanceUntilIdle()
            s.sync()
            s.sync()
            assertEquals(1, s.state.value.pending)
        }
        val again = store(this, Fake(mutableListOf()), cache = file)
        again.restore()
        assertEquals(listOf("new"), again.state.value.items.map { it.title })
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    private fun sentTitles(body: String) = protocolJson.parseToJsonElement(body).jsonObject["changes"]!!.jsonArray
        .map { it.jsonObject["fields"]!!.jsonObject["title"]!!.jsonPrimitive.content }.toSet()

    @Test fun editsMadeOfflineAreSentAfterARestartAndNoPullOverwritesThem() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        // The scope ends when the edits are on disk and every retry has failed, as when the app is killed offline.
        coroutineScope {
            val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1))))
            val s = store(this, fake, cache = file)
            s.sync()
            fake.down = true
            s.update(s.state.value.items[0], mapOf("title" to "new"))
            s.capture("Buy milk", "open", WORK)
        }
        val fake = Fake(mutableListOf(reply(10)))
        val s = store(this, fake, cache = file)
        s.restore()
        assertEquals(setOf("new", "Buy milk"), s.state.value.items.map { it.title }.toSet())
        assertEquals(2, s.state.value.pending)
        fake.pushReply = reply(9, change("a", "older", "open", 200, 8))
        s.sync()
        assertEquals(setOf("new", "Buy milk"), sentTitles(fake.pushes.single()))
        assertEquals(setOf("new", "Buy milk"), s.state.value.items.map { it.title }.toSet())
        // The hub had an older title, so the newer one goes once more.
        fake.pushReply = reply(10)
        s.sync()
        val again = store(this, Fake(mutableListOf()), cache = file)
        again.restore()
        assertEquals(setOf("new", "Buy milk"), again.state.value.items.map { it.title }.toSet())
        assertEquals(0, again.state.value.pending)
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun anEditBeforeTheFirstSyncAndTheCacheOfAnOlderAppKeepWhatIsUnsent() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        coroutineScope {
            store(this, Fake(mutableListOf()).also { it.down = true }, cache = file).capture("Buy milk", "open", WORK)
        }
        // An app from before the thread table: no file for it, and other columns in the head.
        File("${file.path}.thread").delete()
        file.writeText(file.readText().replace("\"columns\":\"", "\"columns\":\"x"))
        val fake = Fake(mutableListOf())
        val s = store(this, fake, cache = file)
        s.restore()
        assertEquals(listOf("Buy milk"), s.state.value.items.map { it.title })
        s.sync()
        assertEquals(setOf("Buy milk"), sentTitles(fake.pushes.single()))
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun aTaskFinishedLongAgoIsKept() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "done", 100, 1))))
        val s = store(this, fake, clock = 400 * 86_400_000L)
        s.sync()
        assertEquals(listOf("one"), s.state.value.items.map { it.title })
    }

    @Test fun aRestartShowsTheCachedRowsAndPullsOnlyWhatChanged() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        val first = store(this, Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1)))), cache = file)
        first.sync()
        val fake = Fake(mutableListOf(reply(6, change("a", "two", "open", 200, 2))))
        val s = store(this, fake, cache = file)
        s.restore()
        assertEquals(listOf("one"), s.state.value.items.map { it.title })
        assertTrue(s.state.value.loaded)
        assertEquals(first.state.value.lastSync, s.state.value.lastSync)
        assertTrue(s.state.value.lastSync > 0)
        s.sync()
        assertEquals(listOf(5L to false), fake.pulled)
        assertEquals(listOf("two"), s.state.value.items.map { it.title })
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun aHubBehindTheCacheReplacesTheCachedRows() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        store(this, Fake(mutableListOf(reply(500, change("a", "live", "open", 100, 500)))), cache = file).sync()
        val s = store(this, Fake(mutableListOf(reply(3, change("b", "scratch", "open", 200, 3)))), cache = file)
        s.restore()
        s.sync()
        assertEquals(listOf("scratch"), s.state.value.items.map { it.title })
        val again = store(this, Fake(mutableListOf()), cache = file)
        again.restore()
        assertEquals(listOf("scratch"), again.state.value.items.map { it.title })
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun anotherHubAheadOfTheCacheIsPulledInFull() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        fun hubReply(
            hub: String,
            version: Int,
            vararg changes: String
        ) = reply(version, *changes).replaceFirst("{", """{"hub":"$hub",""")
        store(
            this,
            Fake(mutableListOf(hubReply("scratch", 3, change("a", "scratch", "open", 100, 3)))),
            cache = file
        ).sync()
        val fake =
            Fake(
                mutableListOf(
                    hubReply("live", 500, change("b", "late", "open", 200, 500)),
                    hubReply("live", 500, change("c", "live", "open", 200, 4), change("b", "late", "open", 200, 500))
                )
            )
        val s = store(this, fake, cache = file)
        s.restore()
        s.sync()
        assertEquals(listOf(3L to false, 0L to true), fake.pulled)
        assertEquals(setOf("live", "late"), s.state.value.items.map { it.title }.toSet())
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun aFullPullDropsRowsTheHubNoLongerHas() = runTest {
        val file = File.createTempFile("codex", ".json").also { it.delete() }
        store(this, Fake(mutableListOf(reply(5, change("a", "old", "open", 100, 1)))), cache = file).sync()
        file.writeText(file.readText().replace("\"columns\":\"", "\"columns\":\"x"))
        val fake = Fake(mutableListOf(reply(3, change("b", "new", "open", 200, 3))))
        val s = store(this, fake, cache = file)
        s.restore()
        assertEquals(listOf("old"), s.state.value.items.map { it.title })
        s.sync()
        assertEquals(listOf(0L to true), fake.pulled)
        assertEquals(listOf("new"), s.state.value.items.map { it.title })
        file.parentFile.listFiles { f -> f.name.startsWith(file.name) }?.forEach { it.delete() }
    }

    @Test fun bulkActionsShowOneSnackAndUndoSkipsARowEditedSince() = runTest {
        val fake = Fake(mutableListOf(reply(5, change("a", "one", "open", 100, 1), change("b", "two", "open", 100, 1))))
        val s = store(this, fake)
        s.sync()
        val snacks = mutableListOf<Pair<String, (() -> Unit)?>>()
        val actions = TaskActions(s, { t, u -> snacks.add(t to u) }, { 5000L })
        val rows = s.state.value.items
        actions.bulk(rows, BulkKind.Done)
        assertEquals(listOf("done", "done"), s.state.value.items.map { it.status })
        assertEquals(1, snacks.size)
        assertEquals("Done 2 tasks", snacks[0].first)
        s.update(s.state.value.items[1], mapOf("status" to "open"))
        snacks[0].second!!()
        assertEquals(listOf("open", "open"), s.state.value.items.map { it.status })
        actions.bulk(listOf(s.state.value.items[0]), BulkKind.Delete)
        assertEquals("Deleted 1 task", snacks[1].first)
        assertEquals(listOf(true, false), s.state.value.items.map { it.deleted })
        snacks[1].second!!()
        assertEquals(listOf(false, false), s.state.value.items.map { it.deleted })
    }

    @Test fun aMoveTakesTheRuleAlongAndOneUndoTakesItBack() = runTest {
        val pulled = reply(5, change("a", "one", "suggested", 100, 1), change("b", "two", "open", 100, 1))
        val s = store(this, Fake(mutableListOf(pulled)))
        s.sync()
        val rows = s.state.value.items
        s.update(rows[0], mapOf("at" to ms(2026, 11, 7, 9), "text" to "Repeats: every saturday 09:00"))
        val snacks = mutableListOf<Pair<String, (() -> Unit)?>>()
        val actions = TaskActions(s, { t, u -> snacks.add(t to u) }, { NOW })
        actions.reschedule(s.state.value.items.filter { it.id == "a" }, ms(2026, 11, 9, 15))
        val moved = s.state.value.items.first { it.id == "a" }
        assertEquals("Moved to Monday 15:00", snacks[0].first)
        assertEquals("Repeats: every monday 15:00", moved.text)
        assertEquals("open", moved.status)
        snacks[0].second!!()
        val back = s.state.value.items.first { it.id == "a" }
        assertEquals("suggested" to ms(2026, 11, 7, 9), back.status to back.at)
        assertEquals("Repeats: every saturday 09:00", back.text)
        actions.reschedule(s.state.value.items, null)
        assertEquals("2 tasks have no date now", snacks[1].first)
    }

    @Test fun anAnswerAboutTasksThatKeptSlidingIsKeptAndHasOneUndo() = runTest {
        val pulled = reply(5, change("a", "one", "suggested", 100, 1), change("b", "two", "suggested", 100, 1))
        val s = store(this, Fake(mutableListOf(pulled)))
        s.sync()
        val slid = mapOf("rolls" to 3, "at" to ms(2026, 10, 30, 9), "rolled_from" to ms(2026, 10, 27, 9))
        s.state.value.items.forEach { s.update(it, slid) }
        val snacks = mutableListOf<Pair<String, (() -> Unit)?>>()
        val actions = TaskActions(s, { t, u -> snacks.add(t to u) }, { NOW })
        fun said() = s.state.value.items.map { listOf(it.status, it.at, it.long("rolls"), it.long("rolled_from")) }
        val before = said()
        val rows = s.state.value.items

        assertEquals(emptyList<Row>(), actions.answerOld(rows, OldAnswer.Drop) { "$it dropped" })
        assertEquals(before.map { listOf("dismissed") + it.drop(1) }, said())
        assertTrue(s.state.value.items.all(::isFinished))
        snacks[0].second!!()
        assertEquals(before, said())

        actions.answerOld(rows, OldAnswer.Today) { "$it today" }
        assertEquals(List(2) { listOf("open", sameTimeToday(rows[0].at, NOW), null, null) }, said())
        actions.answerOld(rows, OldAnswer.Another(Shift.NextWeek)) { "$it moved" }
        assertEquals(List(2) { listOf("open", Shift.NextWeek.at(NOW), null, null) }, said())
        assertEquals(listOf("2 dropped", "2 today", "2 moved"), snacks.map { it.first })
    }

    @Test fun undoOfAPlannedDayGivesEveryTaskTheTimeItHad() = runTest {
        val pulled = reply(5, change("a", "one ~15m", "open", 100, 1), change("b", "two ~1h", "open", 100, 1))
        val s = store(this, Fake(mutableListOf(pulled)))
        s.sync()
        s.update(s.state.value.items.first { it.id == "b" }, mapOf("at" to ms(2026, 11, 6, 9), "rolls" to 1))
        fun said() = s.state.value.items.associate { it.id to listOf(it.at, it.long("rolls")) }
        val before = said()
        val rows = s.state.value.items.associateBy { it.key }
        val (a, b) = s.state.value.items.map { it.key }
        val snacks = mutableListOf<Pair<String, (() -> Unit)?>>()
        val actions = TaskActions(s, { t, u -> snacks.add(t to u) }, { NOW })
        val kept = HashMap<String, String?>()
        val kv = object : KeyValue {
            override fun get(key: String) = kept[key]
            override fun put(key: String, value: String?) { kept[key] = value }
        }
        val desk = DayPlan(kv) { NOW }

        desk.leaveOut(rows.getValue(b), On.Today)
        desk.put(listOf(Slot(a, NOW, 15)), rows, On.Today, actions)
        assertEquals("1 task has a time now, and 1 is for tomorrow", snacks.single().first)
        assertEquals(mapOf("a" to listOf(NOW, null), "b" to listOf(ms(2026, 11, 8, 9), null)), said())
        assertTrue(DayPlan(kv) { NOW }.isPlanned(s.state.value.items))
        snacks.single().second!!()
        assertEquals(before, said())
        assertFalse(desk.isPlanned(s.state.value.items))
    }

    @Test fun undoOfAnEmptyPlanBringsThePlanBeforeBack() = runTest {
        val s = store(this, Fake(mutableListOf(reply(5, change("a", "one ~4h", "open", 100, 1)))))
        s.sync()
        val rows = { s.state.value.items.associateBy { it.key } }
        val a = rows().keys.single()
        var undo: (() -> Unit)? = null
        val actions = TaskActions(s, { _, u -> undo = u }, { NOW })
        val kept = HashMap<String, String?>()
        val kv = object : KeyValue {
            override fun get(key: String) = kept[key]
            override fun put(key: String, value: String?) { kept[key] = value }
        }
        val desk = DayPlan(kv) { NOW }
        desk.takeHour(a, On.Today)
        desk.put(listOf(Slot(a, NOW, 60)), rows(), On.Today, actions)
        desk.leaveOut(rows().getValue(a), On.Today)
        desk.put(emptyList(), rows(), On.Today, actions)
        assertFalse(desk.isPlanned(s.state.value.items))
        undo!!()
        for (plan in listOf(desk, DayPlan(kv) { NOW })) {
            assertTrue(plan.isPlanned(s.state.value.items) && plan.hasHour(rows().getValue(a)))
        }
    }

    @Test fun undoOfAPlanLeavesATaskThatHadItsTimeOutOfIt() = runTest {
        val pulled = reply(5, change("a", "one ~4h", "open", 100, 1), change("b", "two ~1h", "open", 100, 1))
        val s = store(this, Fake(mutableListOf(pulled)))
        s.sync()
        val (nine, ten) = ms(2026, 11, 7, 11) to ms(2026, 11, 7, 12)
        s.update(s.state.value.items.first { it.id == "b" }, mapOf("at" to ten))
        val rows = s.state.value.items.associateBy { it.key }
        val (a, b) = s.state.value.items.map { it.key }
        val snacks = mutableListOf<(() -> Unit)?>()
        val actions = TaskActions(s, { _, u -> snacks.add(u) }, { NOW })
        val kept = HashMap<String, String?>()
        val kv = object : KeyValue {
            override fun get(key: String) = kept[key]
            override fun put(key: String, value: String?) { kept[key] = value }
        }
        val desk = DayPlan(kv) { NOW }
        desk.takeHour(a, On.Today)
        desk.put(listOf(Slot(a, nine, 60), Slot(b, ten, 60)), rows, On.Today, actions)
        // After a restart the hour is still an hour.
        val again = DayPlan(kv) { NOW }
        assertEquals(listOf(true, false), s.state.value.items.map(again::hasHour))
        assertTrue(again.isPlanned(s.state.value.items))
        snacks.single()!!()
        assertFalse(again.isPlanned(s.state.value.items))
        assertFalse(s.state.value.items.any(again::hasHour))
    }

    @Test fun anEditThePhoneCouldNotWriteDownIsSaid() = runTest {
        val dir = File.createTempFile("codex", "")
        val file = File(dir, "rows.json")
        val retries = mutableListOf<() -> Unit>()
        coroutineScope {
            val offline = CodexStore(
                this, { _, _ -> throw IOException("offline") }, { reply(9) }, { true }, {}, { 5000L },
                EmptyCoroutineContext, file, { retries.add(it) }
            )
            offline.capture("Call the bank", "open", "work")
        }
        assertFalse(file.exists())
        assertTrue(dir.delete() && dir.mkdir())
        coroutineScope {
            val s = CodexStore(
                this, { _, _ -> throw IOException("offline") }, { reply(9) }, { true }, {}, { 5000L },
                EmptyCoroutineContext, file, { retries.add(it) }
            )
            s.capture("Call the bank", "open", "work")
        }
        assertEquals(true to 1, file.exists() to retries.size)
        dir.deleteRecursively()
    }

    @Test fun aTimeThatCouldNotBeSavedIsTriedAgain() = runTest {
        var writes = false
        val pulled = reply(5, change("a", "one ~15m", "open", 100, 1))
        val s = store(this, Fake(mutableListOf(pulled)), { writes })
        s.sync()
        val rows = s.state.value.items.associateBy { it.key }
        val said = mutableListOf<String>()
        val actions = TaskActions(s, { t, _ -> said.add(t) }, { NOW })
        val none = object : KeyValue {
            override fun get(key: String): String? = null
            override fun put(key: String, value: String?) = Unit
        }
        val desk = DayPlan(none) { NOW }
        desk.put(listOf(Slot(rows.keys.single(), NOW, 15)), rows, On.Today, actions)
        assertEquals(rows.keys.toList() to emptyList<String>(), desk.failed.map { it.first.key } to said)
        writes = true
        desk.retry(actions)
        assertEquals(emptyList<Pair<Row, Long>>() to listOf("1 task has a time now"), desk.failed to said)
        assertEquals(NOW, s.state.value.items.single().at)
    }
}
