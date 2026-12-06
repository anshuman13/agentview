package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import no.pradhan.agentview.nativeapp.codex.overview.Hit
import no.pradhan.agentview.nativeapp.codex.overview.snippet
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

    @Test fun meetingTitleFallsBackToUntitledForANullOrBlankTitle() {
        fun m(
            title: String?
        ) = Row("meetings", "m", WORK, f = if (title == null) emptyMap() else mapOf("title" to JsonPrimitive(title)))
        assertEquals(listOf("Untitled", "Untitled", "Sync"), listOf(m(null), m("  "), m(" Sync ")).map(::meetingTitle))
    }

    @Test fun pageTitleAndJobNameTrimAndFallBack() {
        fun r(
            table: String,
            key: String,
            v: String?
        ) = Row(table, "x", WORK, f = if (v == null) emptyMap() else mapOf(key to JsonPrimitive(v)))
        assertEquals(
            listOf("Untitled", "Untitled", "Roadmap"),
            listOf(null, "", "  Roadmap ").map {
                pageTitle(r("pages", "title", it))
            }
        )
        assertEquals(
            listOf("Untitled job", "Untitled job", "Nightly"),
            listOf(null, " ", " Nightly ").map {
                jobName(r("jobs", "name", it))
            }
        )
    }

    @Test fun goalTitleTrimsAndFallsBack() {
        fun g(
            v: String?
        ) = Row("items", "x", WORK, f = if (v == null) emptyMap() else mapOf("title" to JsonPrimitive(v)))
        assertEquals(listOf("Untitled", "Untitled", "Ship v2"), listOf(null, " ", " Ship v2 ").map { goalTitle(g(it)) })
    }

    @Test fun pinTextUsesTextThenTitleThenUntitled() {
        fun p(text: String?, title: String?) = Row(
            "items",
            "x",
            WORK,
            f = listOfNotNull(
                text?.let {
                    "text" to JsonPrimitive(it)
                },
                title?.let { "title" to JsonPrimitive(it) }
            ).toMap()
        )
        assertEquals(
            listOf("Budget", "Untitled", "Ship it"),
            listOf(p("  ", " Budget "), p(null, " "), p(" Ship it ", "x")).map(::pinText)
        )
    }

    @Test fun chatNameUsesTheTrimmedNameElseDm() {
        fun c(
            name: String?
        ) = Row("chats", "x", WORK, f = listOfNotNull(name?.let { "name" to JsonPrimitive(it) }).toMap())
        assertEquals(listOf("DM", "DM", "Ana"), listOf(c(null), c("  "), c(" Ana ")).map(::chatName))
    }

    @Test fun replyToUsesTheTrimmedPeopleElseGmailOrSlack() {
        fun r(people: String?, source: String) = Row(
            "items",
            "x",
            WORK,
            f = listOfNotNull(
                people?.let {
                    "people" to JsonPrimitive(it)
                },
                "source" to JsonPrimitive(source)
            ).toMap()
        )
        assertEquals(
            listOf("Ana", "Gmail", "Slack"),
            listOf(r(" Ana ", "slack"), r("  ", "gmail"), r(null, "slack")).map(::replyTo)
        )
    }

    @Test fun taskSearchRowsFindNotesAndOldDoneTasksOfTheProfile() {
        fun r(id: String, status: String, profile: String = WORK, deleted: Boolean = false) =
            Row(
                "items",
                id,
                profile,
                deleted = deleted,
                f = mapOf("title" to JsonPrimitive("budget $id"), "status" to JsonPrimitive(status))
            )
        val items =
            listOf(
                r("open", "open"),
                r("note", "note"),
                r("old", "done"),
                r("gone", "open", deleted = true),
                r("home", "open", PERSONAL),
                r("no", "dismissed")
            )
        assertEquals(listOf("open", "note", "old"), taskSearchRows(items, WORK, "budget").map { it.id })
        assertEquals(listOf("open", "home", "note", "old"), taskSearchRows(items, null, "budget").map { it.id })
        assertEquals(emptyList<String>(), taskSearchRows(items, WORK, " ").map { it.id })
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

    @Test fun hitMetaShowsProfileOnlyUnderAll() {
        val row =
            Row(
                "items",
                "x",
                WORK,
                updatedAt = 900,
                f = mapOf("status" to kotlinx.serialization.json.JsonPrimitive("done"))
            )
        val h = Hit(row, "t", "snip", state = "Done 1 Dec", done = true)
        assertEquals(listOf("Work", "Done 1 Dec", "snip"), hitParts(h, true))
        assertEquals(listOf("Done 1 Dec", "snip"), hitParts(h, false))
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

    @Test fun filterChipsShowInAllAndTasksOrWithNoMatches() {
        assertEquals(
            listOf(true, true, false, false),
            listOf("all", "tasks", "meetings", "wiki").map {
                filterChipsShown(it, 3)
            }
        )
        assertEquals(true, filterChipsShown("meetings", 0))
    }

    // web Task.test.tsx searchMarks: the snippet only when the title has none of the plain words; #tag and @person are
    // not marked.
    @Test fun searchSnipMarksPlainWords() {
        fun task(title: String, text: String? = null, people: String? = null) =
            Row(
                "items",
                "t",
                WORK,
                f = listOfNotNull(
                    "title" to JsonPrimitive(title),
                    text?.let {
                        "text" to JsonPrimitive(it)
                    },
                    people?.let { "people" to JsonPrimitive(it) }
                ).toMap()
            )
        assertEquals(
            "Ask about the rollout plan",
            searchSnip(task("Weekly sync", "Ask about the rollout plan"), "rollout")
        )
        assertEquals("Kari Nordmann", searchSnip(task("Weekly sync", people = "Kari Nordmann"), "kari"))
        assertEquals("", searchSnip(task("Rollout review", "rollout notes"), "rollout"))
        assertEquals("", searchSnip(task("Weekly sync", "rollout"), "#work @kari"))
        assertEquals("rollout", searchPlain("#work rollout @kari is:open"))
        assertEquals("", searchPlain("#work @kari"))
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 6), matchHits("Rollout #work", searchPlain("#work rollout")))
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

    @Test fun titlelessAskRowReadsFirstTextLine() {
        val ask =
            Row(
                "items",
                "a",
                WORK,
                f = mapOf(
                    "source" to JsonPrimitive("slack"),
                    "status" to JsonPrimitive("suggested"),
                    "text" to JsonPrimitive("\nCan you check the invoice?\nMore detail")
                )
            )
        assertEquals("Can you check the invoice?", shownTitle(ask))
        assertEquals(listOf("To" to "Slack", "Re" to "Can you check the invoice?"), mailLines(ask))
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

    @Test fun meetingWhenShowsDayAndClock() {
        codexZone = java.time.ZoneId.of("Europe/Oslo")
        fun t(s: String) = java.time.LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        val now = t("2026-12-03T10:05:00")
        assertEquals("09:00", meetingWhen(t("2026-12-03T09:00:00"), now))
        assertEquals("Tomorrow 09:00", meetingWhen(t("2026-12-04T09:00:00"), now))
        assertEquals("24 Nov 09:15", meetingWhen(t("2026-11-24T09:15:00"), now))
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

    @Test fun tasksSearchOpenIsRemembered() {
        val r = foundTask(foundTask(SearchRecent(), "invoice ", "work:t1"), "is:overdue", "personal:t2")
        assertEquals(SearchRecent(listOf("is:overdue", "invoice"), listOf("task:personal:t2", "task:work:t1")), r)
    }

    @Test fun blankTasksFieldListsRecentQueries() {
        val qs = listOf("a", "is:overdue", "c", "d", "e", "f")
        assertEquals(listOf("a", "is:overdue", "c", "d", "e"), blankQueries(qs, " ", false))
        assertEquals(emptyList<String>(), blankQueries(qs, "inv", false))
        assertEquals(emptyList<String>(), blankQueries(qs, "", true))
    }

    @Test fun clearEmptiesQueriesAndKeepsOpened() {
        val r = SearchRecent(listOf("ship", "pay"), listOf("task:work:t1"))
        assertEquals(SearchRecent(emptyList(), listOf("task:work:t1")), clearQueries(r))
        assertEquals(emptyList<String>(), blankQueries(clearQueries(r).queries, "", false))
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

    @Test fun openedHitsTitlesAnUntitledMeetingUntitled() {
        val st =
            CodexState(
                meetings = listOf(
                    Row("meetings", "m1", WORK),
                    Row("meetings", "m2", WORK, f = mapOf("title" to JsonPrimitive("  ")))
                )
            )
        assertEquals(
            listOf("Untitled" to "Meeting", "Untitled" to "Meeting"),
            openedHits(listOf("meeting:work:m1", "meeting:work:m2"), st, null).map { (_, h) -> h.title to h.snippet }
        )
    }

    @Test fun checkLabelNamesTheShownTitle() {
        fun row(vararg f: Pair<String, String>) = Row(
            "items",
            "t",
            WORK,
            f = f.associate {
                it.first to JsonPrimitive(it.second)
            }
        )
        val memo = row("text" to "Draft the Q3 memo\nfor Kim", "status" to "open")
        assertEquals("Mark Draft the Q3 memo done", checkLabel(memo, false, false, false))
        assertEquals("Mark Untitled done", checkLabel(row("title" to "  ", "status" to "open"), false, false, false))
        assertEquals("Deselect Draft the Q3 memo", checkLabel(memo, false, true, true))
        assertEquals("Select Draft the Q3 memo", checkLabel(memo, false, true, false))
        assertEquals(
            "Restore Draft the Q3 memo",
            checkLabel(row("text" to "Draft the Q3 memo", "status" to "dismissed"), true, false, false)
        )
        assertEquals(
            "Mark not done",
            checkLabel(row("text" to "Draft the Q3 memo", "status" to "done"), true, false, false)
        )
    }
}
