package no.pradhan.agentview.nativeapp.codex.wiki

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.meetings.Decision
import org.junit.Assert.assertEquals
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

    @Test fun staleAndDriftLines() {
        val f = row("facts", "f", "at" to now - 65 * DAY_MS, "used_count" to 4)
        assertEquals("Team · 2 months · Used on 4 days", staleMeta(f, "Team", now))
        assertEquals("Team · 1 month", staleMeta(row("facts", "g", "at" to now - 40 * DAY_MS), "Team", now))
        val d = Drift(f, Decision(row("meetings", "m", "title" to "Standup"), "Move to Friday", now - 30 * 3_600_000L))
        assertEquals("Team · Standup, yesterday: Move to Friday", driftMeta(d, "Team", now))
    }

    @Test fun pageSortMetaAndOlderHeading() {
        val pages = listOf(row("pages", "a", "sort" to 3), row("pages", "b", "sort" to 7))
        assertEquals(
            8L,
            nextPageSort(
                listOf(WikiSection("Teams", listOf(row("pages", "t", "sort" to 99))), WikiSection("Pages", pages))
            )
        )
        assertEquals(1L, nextPageSort(emptyList()))
        assertEquals("0 claims", pageMeta(null, row("pages", "p"), now))
        assertEquals(
            "2 claims · Updated yesterday",
            pageMeta(PageStats(2, 0, now - 30 * 3_600_000L), row("pages", "p"), now)
        )
        assertEquals("Not used by Claude", olderHeading(0))
        assertEquals("Not used by Claude · 2 to confirm", olderHeading(2))
        assertEquals("organization", pageGlyph("Company"))
        assertEquals("file", pageGlyph(null))
    }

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
        assertEquals("""{"by":"you","at":5,"note":"stale"}""", contestJson(" stale ", 5))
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

    @Test fun proposalsAndStaleIds() {
        val g = ClaimGroup(
            "H",
            listOf(Claim(row("facts", "a", "state" to "proposed"), emptyList()), Claim(row("facts", "b"), emptyList()))
        )
        assertEquals(listOf("a"), openProposals(g).map { it.id })
        assertEquals(setOf("b"), staleIdsOf(listOf(row("facts", "a", "state" to "retired"), row("facts", "b"))))
        assertEquals(emptyMap<String, List<Row>>(), claimMentions(listOf(g), emptyList(), "T", memory = true))
        assertEquals(listOf("$WORK:b"), claimMentions(listOf(g), emptyList(), "T", memory = false).keys.toList())
    }
}
