package no.pradhan.agentview.nativeapp.codex.wiki

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.plural

private const val DAYS_PER_MONTH = 30

// What the wiki index and page views show, kept out of the Composables so it can be tested.

// The icon of a page tile, by its section.
fun pageGlyph(
    section: String?
) = when (section) { "Company" -> "organization"
    "Directory" -> "person"
    "Domain" -> "symbol-namespace"
    else -> "file" }

// A stale claim's line: its page, its age in months and how many days chats used it.
fun staleMeta(f: Row, page: String?, now: Long): String {
    val months = ((now - (f.long("at") ?: 0L)) / (DAYS_PER_MONTH * DAY_MS)).toInt()
    val used = f.long("used_count")?.takeIf { it > 0 }
    return "$page · ${plural(months, "month")}" + (used?.let { " · Used on ${plural(it.toInt(), "day")}" } ?: "")
}

// A claim a later decision may have changed: its page, then the meeting, date and decision.
fun driftMeta(
    d: Drift,
    page: String?,
    now: Long
) = "$page · ${meetingTitle(d.decision.meeting)}, ${shortDate(d.decision.at, now)}: ${d.decision.text}"

// The sort of a new page: after the last page in the Pages section.
fun nextPageSort(sections: List<WikiSection>): Long =
    (
        sections.firstOrNull {
            it.name == "Pages"
        }?.pages.orEmpty().maxOfOrNull { it.long("sort") ?: 0L } ?: 0L
        ).coerceAtLeast(0L) + 1

// The page header line: claim count, then when it was last updated.
fun pageMeta(stat: PageStats?, page: Row, now: Long) = listOfNotNull(
    plural(stat?.claims ?: 0, "claim"),
    stat?.updated?.takeIf { it > 0 }?.let { "Updated ${shortDate(maxOf(page.updatedAt, it), now)}" },
).joinToString(" · ")

// Cite copies the page, the claim and its sources with the date.
fun citeText(page: String, f: Row, now: Long): String {
    val srcs = sourcesOf(f).map { it.label }
    val at = f.long("at")?.let { ", ${shortDate(it, now)}" } ?: ""
    return "$page: ${f.str("text") ?: ""}" + if (srcs.isNotEmpty()) " (${srcs.joinToString(", ")}$at)" else ""
}

// The contested field a Contest saves.
fun contestJson(note: String, now: Long): String =
    protocolJson.encodeToString(
        JsonObject.serializer(),
        buildJsonObject {
            put("by", "you")
            put("at", now)
            put("note", note.trim())
        }
    )

// The heading of the Older section, with how many claims wait to be confirmed.
fun olderHeading(toConfirm: Int) = "Not used by Claude" + if (toConfirm > 0) " · $toConfirm to confirm" else ""

// Older claims that are not retired, so Confirm keeps them.
fun staleIdsOf(older: List<Row>) = older.filter { it.str("state") != "retired" }.map { it.id }.toSet()

// The proposed claims of a group, approved together when there are two or more.
fun openProposals(g: ClaimGroup) = g.claims.map { it.fact }.filter { it.str("state") == "proposed" }

// The tasks and meetings each live claim on a page mentions; Memory shows none.
fun claimMentions(
    groups: List<ClaimGroup>,
    rows: List<Mentionable>,
    title: String?,
    memory: Boolean
): Map<String, List<Row>> =
    if (memory) {
        emptyMap()
    } else {
        groups.flatMap { g ->
            g.claims.map {
                it.fact
            }
        }.filter { it.str("state") != "proposed" }.associate { it.key to mentionsOf(rows, it, title) }
    }

// A feed entry's line: its page or Memory, who contested it or its first source, and its age.
fun feedMeta(e: FeedEntry, titles: Map<String, String>, now: Long): String {
    val f = e.fact
    val page = f.str("page_id")?.ifEmpty { null }?.let { titles["${f.profile}:$it"] ?: UNTITLED } ?: "Memory"
    val by = contestOf(f)?.takeIf {
        e.kind == FeedKind.Contested
    }?.let { "by ${it.by}" } ?: sourcesOf(f).firstOrNull()?.label
    return listOfNotNull(page, by, agoText(e.at, now)).joinToString(" · ")
}
