package no.pradhan.agentview.nativeapp.codex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

class AskRowLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun ask(vararg extra: Pair<String, Any?>) = item(
        "a",
        "suggested",
        null,
        WORK,
        "source" to "slack",
        *extra
    ).copy(updatedAt = NOW - 2 * 3_600_000L)

    @Test fun metaNamesWhoAgeSnoozeAndFaq() {
        assertEquals("Kari · 2h", askMeta(ask("people" to "Kari"), NOW))
        assertEquals("Slack · 2h · Snoozed · FAQ", askMeta(ask("snoozed_until" to NOW + 1, "tags" to "faq"), NOW))
    }

    @Test fun statusHidesNoDraftOverAChecklist() {
        assertTrue(showAskStatus("No draft", askParts("hi")))
        assertFalse(showAskStatus("No draft", askParts("hi\n- [ ] look")))
        assertTrue(showAskStatus("Reply ready", askParts("hi\n- [ ] look")))
    }

    @Test fun draftEditsCompareTrimmedAndBlankClears() {
        assertFalse(draftChanged(" ok ", "ok"))
        assertTrue(draftChanged("ok!", "ok"))
        assertFalse(draftChanged("", null))
        assertEquals(mapOf("draft" to null), draftPatch("  "))
        assertEquals(mapOf("draft" to "yes"), draftPatch(" yes "))
    }

    @Test fun historyViewLoadsFailsEmptiesAndLists() {
        val r = ask("people" to "Kari")
        assertEquals(AskHistoryView.Loading, askHistoryView(r, null))
        assertEquals(AskHistoryView.Failed, askHistoryView(r, Result.failure(Exception("x"))))
        assertEquals(
            AskHistoryView.Empty("No replies sent to Kari yet"),
            askHistoryView(r, Result.success(ReplyHistory()))
        )
        assertEquals(
            AskHistoryView.Lines(listOf("${ymd(NOW)} · thanks")),
            askHistoryView(r, Result.success(ReplyHistory(listOf(HistoryLine(NOW, "thanks")))))
        )
    }
}
