package no.pradhan.agentview.nativeapp.codex.wiki

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WikiViewLogicTest {
    private val now = 1_000 * DAY_MS
    private fun row(table: String, id: String, vararg fields: Pair<String, Any>, updatedAt: Long = 0) =
        Row(
            table,
            id,
            WORK,
            updatedAt = updatedAt,
            f = fields.associate { (k, v) -> k to if (v is Number) JsonPrimitive(v) else JsonPrimitive(v.toString()) }
        )

    @Test fun citeContestAndFeed() {
        val src = """[{"kind":"slack","label":"#eng"},{"kind":"pr","label":"PR 4"}]"""
        val f = row(
            "facts",
            "f",
            "text" to "We ship Fridays",
            "sources" to src,
            "at" to now - 30 * 3_600_000L,
            "page_id" to "p"
        )
        assertEquals("Team: We ship Fridays (#eng, PR 4, yesterday)", citeText("Team", f, now))
        assertEquals("Team: x", citeText("Team", row("facts", "g", "text" to "x"), now))
        val titles = mapOf("$WORK:p" to "Team")
        assertEquals(
            "Team · #eng",
            feedMeta(FeedEntry(f, FeedKind.Added, now - 30 * 3_600_000L), titles, now).substringBeforeLast(" · ")
        )
        val contested = row("facts", "c", "contested" to """{"by":"Kim","at":1,"note":""}""")
        assertEquals(
            "Memory · by Kim",
            feedMeta(FeedEntry(contested, FeedKind.Contested, now), titles, now).substringBeforeLast(" · ")
        )
    }

    @Test fun reviewHoldsEveryListOfClaimsUnderItsChip() {
        val facts = listOf(row("facts", "a", "state" to "proposed", "page_id" to "p"), row("facts", "b"))
        val waiting = reviewList(listOf(row("pages", "p")), facts, "all")
        assertEquals(
            listOf("all" to 1, STALE to 2, RECENT to 5),
            reviewChips(waiting, 2, 0, 5).map { it.key to it.count }
        )
        val none = reviewList(emptyList(), emptyList(), "all")
        assertEquals(listOf(CHANGED), reviewChips(none, 0, 1, 0).map { it.key })
        assertTrue(reviewChips(none, 0, 0, 0).isEmpty())
        assertEquals("1 claim to review · 2 stale · 3 maybe changed", reviewMeta(1, 2, 3))
        assertNull(reviewMeta(0, 0, 0))
    }

    @Test fun aLibrarySearchFindsArchivedPages() {
        val pages = listOf(
            row("pages", "a", "title" to "Billing", "state" to "retired", updatedAt = 1),
            row("pages", "b", "title" to "Launch", "state" to "retired", updatedAt = 2),
            row("pages", "c", "title" to "Billing now")
        )
        assertEquals(listOf("a"), searchArchived(pages, "billing").map { it.id })
        assertEquals(listOf("b", "a"), searchArchived(pages, "Archived").map { it.id })
        assertTrue(searchArchived(pages, " ").isEmpty())
    }

    @Test fun proposalsAndStaleIds() {
        val g = ClaimGroup(
            "H",
            listOf(Claim(row("facts", "a", "state" to "proposed"), emptyList()), Claim(row("facts", "b"), emptyList()))
        )
        assertEquals(listOf("a"), openProposals(g).map { it.id })
        val old = listOf(row("facts", "a", "state" to "retired", "at" to 1L), row("facts", "b", "at" to 1L))
        assertEquals(setOf("b"), staleIds(old, null, RETIRE_AFTER * 2))
        assertEquals(listOf("b"), pageClaims(old, null, RETIRE_AFTER * 2).flatMap { it.claims }.map { it.fact.id })
        assertEquals(emptyMap<String, List<Row>>(), claimMentions(listOf(g), emptyList(), "T", memory = true))
        assertEquals(listOf("$WORK:b"), claimMentions(listOf(g), emptyList(), "T", memory = false).keys.toList())
    }
}
