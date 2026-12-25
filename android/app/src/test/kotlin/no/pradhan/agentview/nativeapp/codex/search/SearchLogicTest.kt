package no.pradhan.agentview.nativeapp.codex.search

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.overview.Hit
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.shownTitle
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class SearchLogicTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/task-search.json").readText()).jsonObject

    private val rows = fx.getValue("rows").jsonArray.map { e ->
        val o = e.jsonObject
        Row(
            "items",
            o.getValue(
                "id"
            ).jsonPrimitive.content,
            WORK,
            updatedAt = o["updated_at"]?.jsonPrimitive?.longOrNull ?: 0,
            f = o.filterValues {
                it != JsonNull
            }
        )
    }

    @Test fun shownScopeSharedCases() {
        for (c in fx.getValue("scopes").jsonArray.map { it.jsonObject }) {
            val scope = c.getValue("scope").jsonPrimitive.content
            val groups = listOf(group(scope, c.getValue("hits").jsonPrimitive.content.toInt()))
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("out").jsonPrimitive.content,
                shownScope(groups, scope)
            )
        }
    }

    @Test fun snippetSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/snippet.json").readText()
        ).jsonObject.getValue("cases").jsonArray
        for (c in cases.map { it.jsonObject }) {
            val words = c.getValue("words").jsonArray.map { it.jsonPrimitive.content }
            val texts = c.getValue("texts").jsonArray.map { it.jsonPrimitive.contentOrNull }.toTypedArray()
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("out").jsonPrimitive.content,
                snippet(words, *texts)
            )
        }
    }

    @Test fun hitSnippetSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/snippet.json").readText()
        ).jsonObject.getValue("titled").jsonArray
        for (c in cases.map { it.jsonObject }) {
            val words = c.getValue("words").jsonArray.map { it.jsonPrimitive.content }
            val texts = c.getValue("texts").jsonArray.map { it.jsonPrimitive.contentOrNull }.toTypedArray()
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("out").jsonPrimitive.content,
                hitSnippet(c.getValue("title").jsonPrimitive.content, words, *texts)
            )
        }
    }

    @Test fun searchTasksSharedCases() {
        for (c in fx.getValue("cases").jsonArray.map { it.jsonObject }) {
            val ids = c.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(
                c.getValue(
                    "name"
                ).jsonPrimitive.content,
                ids,
                searchTasks(rows, c.getValue("query").jsonPrimitive.content).map {
                    it.id
                }
            )
        }
    }

    @Test fun searchTasksSharedFilters() {
        val fl = fx.getValue("filters").jsonObject
        fun local(s: String) = java.time.LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        val now = local(fl.getValue("now").jsonPrimitive.content)
        val rows = fl.getValue("rows").jsonArray.map { e ->
            val o = e.jsonObject
            val f = o.filterValues { it != JsonNull }.toMutableMap()
            o["at"]?.jsonPrimitive?.contentOrNull?.let { f["at"] = JsonPrimitive(local(it)) }
            Row(
                "items",
                o.getValue("id").jsonPrimitive.content,
                WORK,
                updatedAt = o["updated_at"]?.jsonPrimitive?.longOrNull ?: 0,
                f = f
            )
        }
        for (c in fl.getValue("cases").jsonArray.map { it.jsonObject }) {
            val ids = c.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(
                c.getValue(
                    "name"
                ).jsonPrimitive.content,
                ids,
                searchTasks(rows, c.getValue("query").jsonPrimitive.content, now).map {
                    it.id
                }
            )
        }
    }

    @Test fun finishedTasksByMonth() {
        val fl = fx.getValue("finished").jsonObject
        fun JsonObject.said(k: String) = getValue(k).jsonPrimitive.content
        fun local(s: String) = java.time.LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        val rows = fl.getValue("rows").jsonArray.map { it.jsonObject }.map { o ->
            Row(
                "items",
                o.said("id"),
                WORK,
                updatedAt = o.getValue("updated_at").jsonPrimitive.long,
                f = o,
                times = mapOf("status" to local(o.said("finished")))
            )
        }
        val now = local(fl.said("now"))
        val query = fl.said("query")
        assertEquals(
            fl.getValue("months").jsonArray.map { it.jsonObject }.map { m ->
                m.said("month") to m.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
            },
            hitGroups(taskSearchRows(rows, WORK, query, now), query, now).map { (month, r) -> month to r.map { it.id } }
        )
    }

    @Test fun matchHitsSharedHighlight() {
        for (c in fx.getValue("highlight").jsonArray.map { it.jsonObject }) {
            val hits = c.getValue("hits").jsonArray.map { it.jsonPrimitive.content.toInt() }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                hits,
                matchHits(c.getValue("text").jsonPrimitive.content, c.getValue("query").jsonPrimitive.content)
            )
        }
    }

    @Test fun taskChipsShared() {
        val ch = fx.getValue("chips").jsonObject
        val labels = ch.getValue("labels").jsonArray.map {
            it.jsonObject.getValue("token").jsonPrimitive.content to
                it.jsonObject.getValue("label").jsonPrimitive.content
        }
        assertEquals(labels, TASK_CHIPS)
        for (c in ch.getValue("cases").jsonArray.map { it.jsonObject }) {
            val name = c.getValue("name").jsonPrimitive.content
            val out = toggleToken(c.getValue("query").jsonPrimitive.content, c.getValue("token").jsonPrimitive.content)
            assertEquals(name, c.getValue("out").jsonPrimitive.content, out)
            assertEquals(
                name,
                c.getValue("on").jsonArray.map {
                    it.jsonPrimitive.content
                },
                TASK_CHIPS.map { it.first }.filter { hasToken(out, it) }
            )
        }
    }

    @Test fun hitStateSharedCases() {
        val st = fx.getValue("states").jsonObject
        val now = st.getValue("now").jsonPrimitive.long
        for (c in st.getValue("cases").jsonArray.map { it.jsonObject }) {
            val o = c.getValue("row").jsonObject
            val row =
                Row(
                    "items",
                    "x",
                    WORK,
                    updatedAt = o["updated_at"]?.jsonPrimitive?.longOrNull ?: 0,
                    f = o.filterValues {
                        it != JsonNull
                    }
                )
            assertEquals(
                c.getValue(
                    "name"
                ).jsonPrimitive.content,
                c["state"]?.jsonPrimitive?.contentOrNull,
                hitState(row, now, {
                    it.toString()
                }, { it.toString() })
            )
        }
    }

    @Test fun hitMetaNamesPersonalOnlyUnderAll() {
        val row =
            Row(
                "items",
                "x",
                WORK,
                updatedAt = 900,
                f = mapOf("status" to kotlinx.serialization.json.JsonPrimitive("done"))
            )
        val h = Hit(row, "t", "snip", state = "Done 1 Dec", done = true)
        assertEquals(listOf("Done 1 Dec", "snip"), hitParts(h, true))
        val own = Hit(row.copy(profile = "personal"), "t", "snip", state = "Done 1 Dec", done = true)
        assertEquals(listOf("Personal", "Done 1 Dec", "snip"), hitParts(own, true))
        assertEquals(listOf("Done 1 Dec", "snip"), hitParts(own, false))
    }

    private fun group(key: String, n: Int) = ScopeGroup(
        key,
        key,
        List(n) {
            Hit(Row("items", "$key$it", WORK), "t$it", "")
        }
    )

    @Test fun scopeHitsShowsFiveEachUnderAllAndOneGroupInAScope() {
        val groups =
            listOf(
                group("tasks", 120),
                group("meetings", 3),
                group("transcripts", 0),
                group("wiki", 0),
                group("jobs", 1)
            )
        assertEquals(
            listOf("tasks" to 5, "meetings" to 3, "jobs" to 1),
            scopeHits(groups, "all").map { (g, l) -> g.key to l.size }
        )
        assertEquals(listOf("tasks" to 50), scopeHits(groups, "tasks").map { (g, l) -> g.key to l.size })
        assertEquals(listOf("tasks" to 100), scopeHits(groups, "tasks", 100).map { (g, l) -> g.key to l.size })
        assertEquals(listOf("meetings" to 3), scopeHits(groups, "meetings").map { (g, l) -> g.key to l.size })
        assertEquals(
            listOf("all" to 124, "tasks" to 120, "meetings" to 3, "jobs" to 1),
            scopeChips(groups).map {
                it.first to it.third
            }
        )
        assertEquals(
            listOf("all" to 0),
            scopeChips(
                groups.map {
                    ScopeGroup(it.key, it.label, emptyList())
                }
            ).map { it.first to it.third }
        )
    }

    @Test fun searchTasksTitlelessNoteTiersOnText() {
        val a =
            Row(
                "items",
                "a",
                WORK,
                f = mapOf("title" to JsonPrimitive("Plan"), "text" to JsonPrimitive("budget review"))
            )
        val b =
            Row(
                "items",
                "b",
                WORK,
                f = mapOf(
                    "title" to JsonPrimitive(""),
                    "text" to JsonPrimitive("budget review notes"),
                    "status" to JsonPrimitive("open")
                )
            )
        assertEquals(listOf("b", "a"), searchTasks(listOf(a, b), "budget review").map { it.id })
        assertEquals("budget review notes", shownTitle(b))
        assertEquals("Plan", shownTitle(a))
    }

    @Test fun shownTitleSharedCases() {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/shown-title.json").readText()).jsonArray
        for (c in cases.map { it.jsonObject }) {
            val f = listOf(
                "title",
                "text"
            ).mapNotNull { k -> c[k]?.takeIf { it !is JsonNull }?.let { k to it } }.toMap()
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("expected").jsonPrimitive.content,
                shownTitle(Row("items", "x", WORK, f = f))
            )
        }
    }

    @Test fun searchMarksSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/search-marks.json").readText()
        ).jsonObject.getValue("cases").jsonArray
        for (c in cases.map { it.jsonObject }) {
            val name = c.getValue("name").jsonPrimitive.content
            fun ints(e: kotlinx.serialization.json.JsonElement) = e.jsonArray.map { it.jsonPrimitive.content.toInt() }
            val m =
                searchMarks(
                    Row("items", "t", WORK, f = c.getValue("row").jsonObject),
                    c.getValue("query").jsonPrimitive.content
                )
            assertEquals(name, ints(c.getValue("title")), m.title)
            val snip = c.getValue("snip").takeIf { it != JsonNull }?.jsonObject
            assertEquals(name, snip?.getValue("text")?.jsonPrimitive?.content, m.snip?.text)
            assertEquals(name, snip?.let { ints(it.getValue("hits")) }, m.snip?.hits)
        }
    }
}

class MeetingSearchTest {
    @Test fun searchMeetingsSharedCases() {
        codexZone = java.time.ZoneId.of("Europe/Oslo")
        fun time(s: String?) = s?.let { java.time.LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli() }
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/meeting-search.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map {
            it.jsonObject
        }
        for (c in cases) {
            val rows = c.getValue("meetings").jsonArray.map { it.jsonObject }.map { o ->
                val f = o.filterKeys {
                    it != "key" && it != "starts_at" && it != "ends_at"
                }.filterValues { it != JsonNull }.toMutableMap()
                time(o["starts_at"]?.jsonPrimitive?.contentOrNull)?.let { f["starts_at"] = JsonPrimitive(it) }
                Row("meetings", o.getValue("key").jsonPrimitive.content, WORK, f = f)
            }
            val words = c.getValue("words").jsonArray.map { it.jsonPrimitive.content }
            val people = c["people"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList()
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                c.getValue("out").jsonArray.map {
                    it.jsonPrimitive.content
                },
                searchMeetings(rows, words, time(c.getValue("now").jsonPrimitive.content)!!, people).map { it.id }
            )
        }
    }

    @Test fun attendsSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/meeting-search.json").readText()
        ).jsonObject.getValue("attends").jsonArray.map {
            it.jsonObject
        }
        for (c in cases) {
            val f = c["meeting"]?.takeIf { it != JsonNull }?.let { mapOf("people" to it) } ?: emptyMap()
            val row = Row("meetings", "m", WORK, f = f)
            assertEquals(
                c.getValue(
                    "name"
                ).jsonPrimitive.content,
                c.getValue(
                    "out"
                ).jsonPrimitive.content.toBoolean(),
                attends(
                    row,
                    c.getValue("people").jsonArray.map {
                        it.jsonPrimitive.content
                    }
                )
            )
        }
    }
}

class WikiJobSearchTest {
    @Test fun searchWikiJobsSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/wiki-job-search.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map {
            it.jsonObject
        }
        for (c in cases) {
            fun rows(k: String, table: String) = c.getValue(k).jsonArray.map { it.jsonObject }.map { o ->
                Row(
                    table,
                    o.getValue(
                        "key"
                    ).jsonPrimitive.content,
                    WORK,
                    updatedAt = o["updated_at"]?.jsonPrimitive?.longOrNull ?: 0,
                    f = o.filterKeys {
                        it != "key" && it != "updated_at"
                    }
                )
            }
            val out = c.getValue("out").jsonObject
            fun ids(k: String) = out.getValue(k).jsonArray.map { it.jsonPrimitive.content }
            val got =
                searchWikiJobs(
                    rows(
                        "pages",
                        "wiki_pages"
                    ),
                    rows("claims", "wiki_facts"),
                    rows("jobs", "jobs"),
                    c.getValue("words").jsonArray.map {
                        it.jsonPrimitive.content
                    },
                    c["people"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList()
                )
            val name = c.getValue("name").jsonPrimitive.content
            assertEquals(name, ids("pages"), got.pages.map { it.id })
            assertEquals(name, ids("claims"), got.claims.map { it.id })
            assertEquals(name, ids("jobs"), got.jobs.map { it.id })
        }
    }
}

class SearchRecentTest {
    private val fx = Json.parseToJsonElement(File("../../shared/fixtures/search-recent.json").readText()).jsonObject
    private fun strings(e: kotlinx.serialization.json.JsonElement) = e.jsonArray.map { it.jsonPrimitive.content }

    @Test fun rememberQueryAndOpenShared() {
        for ((key, f) in listOf(
            "query" to ::rememberQuery,
            "open" to ::rememberOpen
        )) for (c in fx.getValue(key).jsonArray.map {
            it.jsonObject
        }) {
            assertEquals(
                "$key ${c.getValue("name").jsonPrimitive.content}",
                strings(c.getValue("out")),
                f(strings(c.getValue("list")), c.getValue("value").jsonPrimitive.content)
            )
        }
    }

    @Test fun parseRecentShared() {
        for (c in fx.getValue("parse").jsonArray.map { it.jsonObject }) {
            val out = c.getValue("out").jsonObject
            val r = parseRecent(c.getValue("json").jsonPrimitive.contentOrNull)
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                SearchRecent(strings(out.getValue("queries")), strings(out.getValue("opened"))),
                r
            )
            assertEquals(r, parseRecent(encodeRecent(r)))
        }
    }

    @Test fun openedHitsReadsLiveRowsAndDropsGone() {
        fun r(
            table: String,
            id: String,
            vararg f: Pair<String, String>,
            profile: String = WORK,
            deleted: Boolean = false
        ) =
            Row(table, id, profile, deleted = deleted, f = f.associate { (k, v) -> k to JsonPrimitive(v) })
        val st = CodexState(
            items = listOf(
                r("items", "t1", "title" to "Budget", "status" to "done"),
                r("items", "t2", "title" to "Gone", deleted = true)
            ),
            pages = listOf(r("pages", "p1", "title" to "Rollout")),
            jobs = listOf(r("jobs", "j1", "name" to "Digest", profile = PERSONAL)),
        )
        val keys = listOf("wiki:work:p1", "task:work:t2", "job:personal:j1", "task:work:t1", "meeting:work:nope")
        assertEquals(
            listOf("wiki" to "Rollout", "job" to "Digest", "task" to "Budget"),
            openedHits(keys, st, null).map { (k, h) -> k to h.title }
        )
        assertEquals(listOf("wiki", "task"), openedHits(keys, st, WORK).map { it.first })
        assertEquals(true, openedHits(keys, st, WORK)[1].second.done)
    }
}
