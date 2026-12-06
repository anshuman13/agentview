package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.overview.NeedsPick
import no.pradhan.agentview.nativeapp.codex.overview.OVERDUE
import no.pradhan.agentview.nativeapp.codex.overview.PlainRow
import no.pradhan.agentview.nativeapp.codex.overview.TodayEntry
import no.pradhan.agentview.nativeapp.codex.overview.TodayTaskText
import no.pradhan.agentview.nativeapp.codex.overview.UpNextPick
import no.pradhan.agentview.nativeapp.codex.overview.UpNextRow
import no.pradhan.agentview.nativeapp.codex.overview.askAction
import no.pradhan.agentview.nativeapp.codex.overview.needAction
import no.pradhan.agentview.nativeapp.codex.overview.needsCap
import no.pradhan.agentview.nativeapp.codex.overview.needsPreview
import no.pradhan.agentview.nativeapp.codex.overview.overviewNextText
import no.pradhan.agentview.nativeapp.codex.overview.todayRows
import no.pradhan.agentview.nativeapp.codex.overview.todayTaskText
import no.pradhan.agentview.nativeapp.codex.overview.upNext
import no.pradhan.agentview.nativeapp.codex.overview.upNextRows
import no.pradhan.agentview.nativeapp.codex.tasks.BoardColumn
import no.pradhan.agentview.nativeapp.codex.tasks.WeekBoard
import no.pradhan.agentview.nativeapp.codex.tasks.WeekCell
import no.pradhan.agentview.nativeapp.codex.tasks.taskDay
import no.pradhan.agentview.nativeapp.codex.tasks.weekBoard
import no.pradhan.agentview.nativeapp.codex.tasks.weekStrip
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class OverviewLogicTest {
    private fun time(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull?.let {
        LocalDateTime.parse(
            it
        ).atZone(codexZone).toInstant().toEpochMilli()
    }
    private fun rows(c: JsonObject, k: String) = c.getValue(
        k
    ).jsonArray.map { it.jsonObject }.map {
        PlainRow(
            it.getValue("key").jsonPrimitive.content,
            time(it, "at"),
            time(it, "ends_at"),
            it["status"]?.jsonPrimitive?.contentOrNull,
            it["rank"]?.jsonPrimitive?.content?.toLong()
        )
    }

    @Test fun upNextSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/up-next.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val out = c.getValue("out").jsonObject
            val want = UpNextPick(
                out["meeting"]?.jsonPrimitive?.contentOrNull,
                out["task"]?.jsonPrimitive?.contentOrNull,
                out["lead"]?.jsonPrimitive?.contentOrNull
            )
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                upNext(rows(c, "meetings"), rows(c, "tasks"), time(c, "now")!!)
            )
        }
    }

    @Test fun taskDaySharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/task-days.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val out = c.getValue("out").jsonPrimitive.content
            val want = if (out[0].isDigit()) time(c, "out").toString() else out
            assertEquals(c.getValue("name").jsonPrimitive.content, want, taskDay(time(c, "at"), time(c, "now")!!))
        }
    }

    @Test fun weekStripSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/week-strip.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val want = c.getValue(
                "out"
            ).jsonArray.map { it.jsonObject }.map {
                WeekCell(
                    time(it, "day")!!,
                    it.getValue("tasks").jsonPrimitive.content.toInt(),
                    it.getValue("meetings").jsonPrimitive.content.toInt()
                )
            }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                weekStrip(rows(c, "tasks"), rows(c, "meetings"), time(c, "now")!!)
            )
        }
    }

    @Test fun weekBoardSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/week-board.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val out = c.getValue("out").jsonObject
            val keys = { o: JsonObject, k: String -> o.getValue(k).jsonArray.map { it.jsonPrimitive.content } }
            val rest = out.getValue("rest").jsonObject
            val want = WeekBoard(
                out.getValue(
                    "columns"
                ).jsonArray.map { it.jsonObject }.map {
                    BoardColumn(
                        time(it, "day")!!,
                        keys(it, "tasks"),
                        keys(it, "meetings")
                    )
                },
                rest.getValue("later").jsonPrimitive.content.toInt(),
                rest.getValue("nodate").jsonPrimitive.content.toInt()
            )
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                weekBoard(rows(c, "tasks"), rows(c, "meetings"), time(c, "now")!!)
            )
        }
    }

    @Test fun todayRowsSharedCases() {
        codexZone = ZoneId.of("Europe/Oslo")
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/today-rows.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val p = c.getValue("pick").jsonObject
            val pick = UpNextPick(
                p["meeting"]?.jsonPrimitive?.contentOrNull,
                p["task"]?.jsonPrimitive?.contentOrNull,
                p["lead"]?.jsonPrimitive?.contentOrNull
            )
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { o ->
                TodayEntry(
                    o.getValue("kind").jsonPrimitive.content,
                    o["key"]?.jsonPrimitive?.contentOrNull,
                    o["keys"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty(),
                    o["count"]?.jsonPrimitive?.content?.toInt() ?: 0
                )
            }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                todayRows(
                    rows(c, "overdue"),
                    rows(c, "meetings"),
                    rows(c, "tasks"),
                    pick,
                    time(c, "now")!!,
                    c["unassigned"]?.jsonPrimitive?.content?.toInt() ?: 0,
                    c["brief"]?.jsonPrimitive?.content?.toBoolean() ?: false
                )
            )
        }
    }

    @Test fun needsPreviewSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/needs-preview.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val needs = c.getValue(
                "needs"
            ).jsonArray.map {
                it.jsonObject.let { n ->
                    n.getValue("key").jsonPrimitive.content to n.getValue("kind").jsonPrimitive.content
                }
            }
            val queue = c.getValue("queue").jsonArray.map { it.jsonObject.getValue("key").jsonPrimitive.content }
            val o = c.getValue("out").jsonObject
            val want = NeedsPick(
                o.getValue("keys").jsonArray.map { it.jsonPrimitive.content },
                o.getValue("total").jsonPrimitive.content.toInt()
            )
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                want,
                needsPreview(needs, queue, c.getValue("cap").jsonPrimitive.content.toInt())
            )
        }
    }

    @Test fun upNextRowsSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/up-next-rows.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val needs = c.getValue(
                "needs"
            ).jsonArray.map {
                it.jsonObject.let { n ->
                    n.getValue("key").jsonPrimitive.content to n.getValue("kind").jsonPrimitive.content
                }
            }
            val queue = c.getValue("queue").jsonArray.map { it.jsonObject.getValue("key").jsonPrimitive.content }
            val p = c.getValue("pick").jsonObject
            val pick = UpNextPick(
                p["meeting"]?.jsonPrimitive?.contentOrNull,
                p["task"]?.jsonPrimitive?.contentOrNull,
                p["lead"]?.jsonPrimitive?.contentOrNull
            )
            val o = c.getValue("out").jsonObject
            val rows = o.getValue(
                "rows"
            ).jsonArray.map { it.jsonObject }.map { r ->
                UpNextRow(
                    r.getValue("kind").jsonPrimitive.content,
                    r["key"]?.jsonPrimitive?.contentOrNull,
                    r["count"]?.jsonPrimitive?.content?.toInt() ?: 0
                )
            }
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                rows to o.getValue("count").jsonPrimitive.content.toInt(),
                upNextRows(needs, queue, pick, c.getValue("cap").jsonPrimitive.content.toInt())
            )
        }
    }

    @Test fun needsCapSharedCases() {
        val caps = Json.parseToJsonElement(
            File("../../shared/fixtures/up-next-rows.json").readText()
        ).jsonObject.getValue("caps").jsonArray.map { it.jsonObject }
        for (c in caps) assertEquals(
            c.toString(),
            c.getValue("out").jsonPrimitive.content.toInt(),
            needsCap(c.getValue("width").jsonPrimitive.content.toInt())
        )
    }

    @Test fun compactPhoneShowsTwoNeedsAndCountsTheRest() {
        val needs = listOf("a" to "justEnded", "b" to "dm", "c" to "dm", "d" to "dm")
        val (rows, count) = upNextRows(needs, emptyList(), UpNextPick("m", "t", "meeting"), needsCap(411))
        assertEquals(
            listOf(
                UpNextRow("need", "a"),
                UpNextRow("need", "b"),
                UpNextRow("more", count = 2),
                UpNextRow("meeting"),
                UpNextRow("task")
            ),
            rows
        )
        assertEquals(4, count)
    }

    @Test fun needActionSharedCases() {
        val cases = Json.parseToJsonElement(
            File("../../shared/fixtures/needs-action.json").readText()
        ).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) assertEquals(
            c.toString(),
            c.getValue("out").jsonPrimitive.contentOrNull,
            needAction(c.getValue("kind").jsonPrimitive.contentOrNull)
        )
    }

    @Test fun askActionAndSentMessageSharedCases() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/needs-action.json").readText()).jsonObject
        fun s(o: kotlinx.serialization.json.JsonObject, k: String) = o.getValue(k).jsonPrimitive.contentOrNull
        for (c in f.getValue(
            "ask"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            s(c, "name"),
            s(c, "out"),
            askAction(s(c, "source"), s(c, "draft"), s(c, "tags"))
        )
        for (c in f.getValue(
            "sent"
        ).jsonArray.map { it.jsonObject }) assertEquals(s(c, "status"), s(c, "out"), sentMessage(s(c, "status")!!))
    }

    // web Overview.test.tsx: a blank Today task is Untitled, an overdue row's meta is its due text and its badge
    // Overdue.
    @Test fun todayTaskTextTitlesAndOverdueMeta() {
        codexZone = ZoneId.of("Europe/Oslo")
        val now = LocalDateTime.parse("2026-12-04T12:00").atZone(codexZone).toInstant().toEpochMilli()
        fun task(title: String, at: Long?) = Row(
            "items",
            "t",
            WORK,
            f = listOfNotNull(
                "title" to kotlinx.serialization.json.JsonPrimitive(title),
                "status" to kotlinx.serialization.json.JsonPrimitive("open"),
                at?.let { "at" to kotlinx.serialization.json.JsonPrimitive(it) }
            ).toMap()
        )
        assertEquals(
            TodayTaskText("Untitled", "3d late", null, OVERDUE),
            todayTaskText(task("", now - 3 * 86_400_000L), true, "At risk", TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            TodayTaskText("Send invoice", null, "Slack"),
            todayTaskText(task("Send invoice", null), false, null, TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            TodayTaskText("Send invoice", null, "At risk"),
            todayTaskText(task("Send invoice", now + 3_600_000L), false, "At risk", TaskMetaParts("", "", "Slack"), now)
        )
        assertEquals(
            null,
            todayTaskText(task("Send invoice", now - 86_400_000L), false, null, TaskMetaParts("", "", ""), now).badge
        )
        assertEquals("Untitled", shownTitle(task(" ", null)))
        assertEquals("Send invoice", shownTitle(task("Send invoice", null)))
    }

    // A meeting in the "Nothing today. Next:" hint shows its clock time; a dated task keeps "morning".
    @Test fun overviewNextTextShowsMeetingsByClockTime() {
        codexZone = ZoneId.of("Europe/Oslo")
        fun t(s: String) = LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        val now = t("2026-12-04T10:00")
        fun p(v: Any) = kotlinx.serialization.json.JsonPrimitive(v.toString())
        val standup = Row(
            "meetings",
            "m",
            WORK,
            f = mapOf(
                "title" to p("Standup"),
                "starts_at" to kotlinx.serialization.json.JsonPrimitive(t("2026-12-05T09:00"))
            )
        )
        val task = Row(
            "items",
            "t",
            WORK,
            f = mapOf(
                "title" to p("Pay rent"),
                "status" to p("open"),
                "at" to kotlinx.serialization.json.JsonPrimitive(t("2026-12-05T09:00"))
            )
        )
        assertEquals(
            "Nothing today. Next: tomorrow 09:00 Standup",
            overviewNextText("Nothing today", null, standup, now)
        )
        val later = Row(
            "meetings",
            "m2",
            WORK,
            f = mapOf(
                "title" to p("Standup"),
                "starts_at" to kotlinx.serialization.json.JsonPrimitive(t("2026-12-05T10:00"))
            )
        )
        assertEquals(
            "Nothing today. Next: tomorrow morning Pay rent",
            overviewNextText("Nothing today", task, later, now)
        )
        assertEquals("Nothing today", overviewNextText("Nothing today", null, null, now))
    }

    @Test fun overviewNextTextNamesAnUntitledMeeting() {
        codexZone = ZoneId.of("Europe/Oslo")
        fun t(s: String) = LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        val m = Row(
            "meetings",
            "m",
            WORK,
            f = mapOf("starts_at" to kotlinx.serialization.json.JsonPrimitive(t("2026-12-04T14:00")))
        )
        assertEquals(
            "Nothing today. Next: 14:00 Untitled",
            overviewNextText("Nothing today", null, m, t("2026-12-04T10:00"))
        )
        val blank = Row(
            "meetings",
            "b",
            WORK,
            f = mapOf(
                "starts_at" to kotlinx.serialization.json.JsonPrimitive(t("2026-12-04T14:00")),
                "title" to kotlinx.serialization.json.JsonPrimitive("  ")
            )
        )
        assertEquals(
            "Nothing today. Next: 14:00 Untitled",
            overviewNextText("Nothing today", null, blank, t("2026-12-04T10:00"))
        )
    }
}
