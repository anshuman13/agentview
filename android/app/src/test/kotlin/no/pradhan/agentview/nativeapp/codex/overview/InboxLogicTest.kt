package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val NOW = 1_800_000_000_000L
private const val THREAD = "https://slack.example.com/archives/rollout"

class InboxLogicTest {
    private fun ask(id: String, people: String?, minutes: Int, vararg more: Pair<String, Any?>) = Row(
        "items",
        id,
        WORK,
        times = mapOf("source" to NOW - minutes * 60_000L),
        f = (
            mapOf("title" to id, "source" to "slack", "status" to "open", "people" to people, "source_url" to THREAD) +
                more
            ).mapValues { toJson(it.value) }
    )

    private fun ids(rows: Cut<Row>) = rows.rows.map { it.id }

    @Test fun theFiveNewestAsksStandByPerson() {
        val items = listOf(
            ask("ada-old", "Ada Lovelace · DM", 50),
            ask("grace", "Grace Hopper · #stores", 20),
            ask("ada-new", "ada lovelace · #rollout", 10),
            ask("alan", "Alan Turing · DM", 30),
            ask("mail", "Edsger Dijkstra", 40, "source" to "gmail"),
            ask("sixth", "Barbara Liskov · DM", 60),
        )
        val asks = homeAsks(items, WORK, NOW)
        assertEquals(listOf("ada-new", "ada-old", "grace", "alan", "mail"), ids(asks))
        assertEquals(1, asks.more)
    }

    @Test fun onlyWhatAPersonAskedForIsAnAsk() {
        val no = listOf(
            ask("dated", "Ada Lovelace · DM", 1, "at" to NOW),
            ask("done", "Ada Lovelace · DM", 1, "status" to "done"),
            ask("said:1", "Ada Lovelace · DM", 1),
            ask("typed", "Ada Lovelace", 1, "source" to "capture"),
            ask("nobody", null, 1),
            ask("snoozed", "Ada Lovelace · DM", 1, "snoozed_until" to NOW + 1),
            ask("deleted", "Ada Lovelace · DM", 1).copy(deleted = true),
            ask("other", "Ada Lovelace · DM", 1).copy(profile = PERSONAL),
        )
        assertEquals(listOf("yes"), ids(homeAsks(no + ask("yes", "Ada Lovelace · DM", 1), WORK, NOW)))
    }

    @Test fun everyOtherOpenTaskWithoutADateIsListed() {
        val items = listOf(
            ask("ask", "Ada Lovelace · DM", 1),
            ask("said:1", "Ada Lovelace · DM", 2),
            ask("dated", null, 1, "at" to NOW),
            ask("note", null, 1, "status" to "note"),
        ) + (1..6).map { ask("typed$it", null, 10 + it, "source" to "capture") }
        val rows = homeUndated(items, null)
        assertEquals(listOf("said:1", "typed1", "typed2", "typed3", "typed4"), ids(rows))
        assertEquals(2, rows.more)
    }

    @Test fun replyOpensTheThreadUnlessADraftCanBeSent() {
        assertEquals(THREAD, replyLink(ask("a", "Ada Lovelace · DM", 1)))
        assertNull(replyLink(ask("a", "Ada Lovelace · DM", 1, "draft" to "Yes, on Friday")))
        assertNull(replyLink(ask("a", "Ada Lovelace · DM", 1, "source_url" to null)))
        val mail = ask("a", "Ada Lovelace", 1, "source" to "gmail", "draft" to "Yes, on Friday")
        assertEquals(THREAD, replyLink(mail))
    }

    @Test fun anAskNamesItsPersonAndPlace() {
        val slack = ask("a", "Ada Lovelace · #rollout", 1)
        assertEquals("Ada Lovelace" to "#rollout", askPerson(slack) to askPlace(slack))
        val mail = ask("a", "Ada Lovelace", 1)
        assertEquals("Ada Lovelace" to "", askPerson(mail) to askPlace(mail))
    }

    @Test fun aWaitingChatSaysWhatItAsksOnOneShortLine() {
        assertEquals("Run the tests?", chatWaitText(LiveChat("c", ask = "\nRun the tests?\nbun test")))
        assertEquals("Out of budget", chatWaitText(LiveChat("c", run = LiveRun("r", why = "Out of budget"))))
        assertEquals("Needs you", chatWaitText(LiveChat("c", pending = 1)))
        assertEquals("a".repeat(60) + "...", chatWaitText(LiveChat("c", ask = "a".repeat(80))))
    }

    @Test fun failingCalendarsAreCountedAndComeFirstInStatus() {
        val scans = listOf(
            SyncScan("slack", ok = 2),
            SyncScan("calendar:work", ok = 1, error = "expired", failed = 2),
            SyncScan("calendar:personal", ok = 1, error = "expired", failed = 2),
        )
        assertEquals("2 calendars not syncing", calendarsText(failedCalendars(scans).size))
        assertEquals("1 calendar not syncing", calendarsText(1))
        assertEquals(listOf("calendar:work", "calendar:personal", "slack"), shownScans(scans).map { it.scan })
    }
}
