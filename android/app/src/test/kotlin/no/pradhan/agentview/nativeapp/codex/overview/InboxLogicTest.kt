package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.toJson
import org.junit.Assert.assertEquals
import org.junit.Test

class InboxLogicTest {
    private fun ask(id: String, vararg f: Pair<String, Any?>) = Row(
        "items",
        id,
        WORK,
        f = (mapOf("source" to "slack", "status" to "open", "people" to "Ada Lovelace · DM") + f)
            .mapValues { toJson(it.value) }
    )

    @Test fun onlyWhatAPersonAskedForIsAnAsk() {
        val rows = listOf(
            ask("slack"),
            ask("mail", "source" to "gmail"),
            ask("suggested", "status" to "suggested"),
            ask("dated", "at" to 1_800_000_000_000L),
            ask("done", "status" to "done"),
            ask("said:1"),
            ask("typed", "source" to "capture"),
            ask("nobody", "people" to null),
            ask("deleted").copy(deleted = true),
        )
        assertEquals(listOf("slack", "mail", "suggested"), rows.filter(::isAsk).map { it.id })
    }

    @Test fun anAskNamesItsPersonAndPlace() {
        val slack = ask("a", "people" to "Ada Lovelace · #rollout")
        assertEquals("Ada Lovelace" to "#rollout", askPerson(slack) to askPlace(slack))
        val mail = ask("a", "people" to "Ada Lovelace")
        assertEquals("Ada Lovelace" to "", askPerson(mail) to askPlace(mail))
    }

    @Test fun failingCalendarsComeFirstInStatus() {
        val scans = listOf(
            SyncScan("slack", ok = 2),
            SyncScan("calendar:work", ok = 1, error = "expired", failed = 2),
            SyncScan("calendar:personal", ok = 1, error = "expired", failed = 2),
        )
        assertEquals(listOf("calendar:work", "calendar:personal", "slack"), shownScans(scans).map { it.scan })
    }
}
