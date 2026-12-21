package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.ParsedTask
import no.pradhan.agentview.nativeapp.codex.meetings.countdown
import no.pradhan.agentview.nativeapp.codex.meetings.joinMinutes
import no.pradhan.agentview.nativeapp.codex.meetings.meetingMeta
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.codex.overview.meetingsOf
import no.pradhan.agentview.nativeapp.codex.overview.searchAll
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.overview.transcriptHits
import no.pradhan.agentview.nativeapp.codex.tasks.WeekCell
import no.pradhan.agentview.nativeapp.codex.tasks.boardRows
import no.pradhan.agentview.nativeapp.codex.tasks.nextRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.parseRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.ranked
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.codex.tasks.takeTags
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

private fun ms(y: Int, m: Int, d: Int, h: Int = 0, mi: Int = 0) = ZonedDateTime.of(
    y,
    m,
    d,
    h,
    mi,
    0,
    0,
    ZoneId.of("UTC")
).toInstant().toEpochMilli()

// Saturday 7 November 2026, 10:30.
val NOW = ms(2026, 11, 7, 10, 30)

fun item(
    id: String,
    status: String = "open",
    at: Long? = null,
    profile: String = WORK,
    vararg extra: Pair<String, Any?>
): Row {
    val f = ITEM_FIELDS.associateWith { JsonNull as kotlinx.serialization.json.JsonElement }.toMutableMap()
    f["title"] = JsonPrimitive("task $id")
    f["status"] = JsonPrimitive(status)
    if (at != null) f["at"] = JsonPrimitive(at)
    for ((k, v) in extra) f[k] = toJson(v)
    return Row("items", id, profile, updatedAt = NOW - 1000, f = f)
}

class CodexLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun mergeKeepsTheNewerColumnAndFlagsLocalEdits() {
        val local = edited(item("a"), mapOf("title" to "mine"), NOW)
        val incoming =
            Row(
                "items",
                "a",
                WORK,
                updatedAt = NOW - 5000,
                version = 3,
                times = mapOf(
                    "title" to NOW - 5000,
                    "status" to NOW + 10
                ),
                f = ITEM_FIELDS.associateWith {
                    JsonNull
                } + ("title" to JsonPrimitive("theirs")) + ("status" to JsonPrimitive("done"))
            )
        val m = mergeIncoming(local, incoming)
        assertEquals("mine", m.title)
        assertEquals("done", m.status)
        assertTrue(m.dirty)
        assertEquals(3, m.version)
        assertFalse(mergeIncoming(null, incoming).dirty)
    }

    @Test fun anEditOutdatesTheValueItReplaces() {
        val row = item("a").copy(times = mapOf("title" to NOW + 5000))
        val e = edited(row, mapOf("title" to "x"), NOW)
        assertEquals(NOW + 5001, e.times["title"])
        assertTrue(e.dirty)
    }

    @Test fun onlyTimedColumnsGoToTheHub() {
        val change = rowToChange(edited(item("a"), mapOf("priority" to 3, "deleted" to true), NOW))
        val fields = change["fields"].toString()
        assertTrue(fields.contains("\"priority\":3"))
        assertFalse(fields.contains("title"))
        assertEquals("true", change["deleted"].toString())
        assertEquals(NOW.toString(), change["updated_at"].toString())
    }

    @Test fun captureSplitsTitleAndNotesAndTimesTheFields() {
        val r =
            newCapture(
                "Call bank\nabout the loan",
                "open",
                PERSONAL,
                NOW,
                at = NOW + 1,
                extra = mapOf("tags" to "home")
            )
        assertEquals("Call bank", r.title)
        assertEquals("about the loan", r.text)
        assertEquals("open", r.status)
        assertEquals("capture", r.source)
        assertEquals(setOf("title", "text", "source", "status", "at", "tags"), r.times.keys)
        assertTrue(r.dirty)
    }

    @Test fun splitSeparatesOverdueTodayAndLater() {
        val items = listOf(
            item(
                "late",
                at = ms(2026, 11, 6, 9)
            ),
            item("none"), item("now", at = ms(2026, 11, 7, 8)), item("soon", at = ms(2026, 11, 7, 15)),
            item(
                "tomorrow",
                at = ms(2026, 11, 8, 9)
            ),
            item("doneToday", "done").copy(times = mapOf("status" to NOW - 1000)),
            item("doneOld", "done").copy(times = mapOf("status" to ms(2026, 11, 5))), item("gone").copy(deleted = true),
            item("other", profile = PERSONAL), item("ask", "suggested"),
        )
        val s = split(items, WORK, NOW)
        assertEquals(listOf("late"), s.overdue.map { it.id })
        assertEquals(listOf("none", "now"), s.today.map { it.id })
        assertEquals(listOf("soon", "tomorrow"), s.later.map { it.id })
        assertEquals(listOf("doneToday"), s.doneToday.map { it.id })
        assertEquals(listOf("ask"), s.review.map { it.id })
        assertEquals(
            8,
            split(items, null, NOW).let {
                it.overdue.size + it.today.size + it.later.size + it.review.size + it.doneToday.size
            }
        )
    }

    @Test fun doneTodayKeepsSuggestedTasksTheDoneCheckDismissedToday() {
        val today = mapOf("status" to NOW - 1000)
        val items = listOf(
            item("codex", "dismissed", extra = *arrayOf("tags" to "slack auto-done")).copy(times = today),
            item("mine", "dismissed").copy(times = today),
            item(
                "older",
                "dismissed",
                extra = *arrayOf("tags" to "auto-done")
            ).copy(times = mapOf("status" to ms(2026, 11, 5))),
            item("nobody", "dismissed", extra = *arrayOf("tags" to "auto-done was-unassigned")).copy(times = today),
        )
        assertEquals(listOf("codex"), split(items, WORK, NOW).doneToday.map { it.id })
        assertEquals(
            mapOf("status" to "suggested", "tags" to "slack keep-open"),
            reopenPatch("slack auto-done", "suggested")
        )
    }

    @Test fun boardColumnsHoldTheirRowsWithOverdueFirstInToday() {
        val items = listOf(
            item("pm", at = ms(2026, 11, 7, 15)),
            item("late", at = ms(2026, 11, 6, 9)),
            item("untimed"),
            item("tue", at = ms(2026, 11, 10, 9)),
            item("far", at = ms(2026, 11, 20, 9)),
            item("done", "done", at = ms(2026, 11, 8, 9)),
        )
        val f = SYNCED_FIELDS.getValue("meetings").associateWith {
            JsonNull as kotlinx.serialization.json.JsonElement
        }.toMutableMap()
        f["title"] = JsonPrimitive("Standup")
        f["starts_at"] = JsonPrimitive(ms(2026, 11, 8, 9))
        val standup = Row("meetings", "m1", WORK, updatedAt = NOW, f = f)
        val b = boardRows(split(items, null, NOW), listOf(standup), NOW)
        assertEquals(7, b.days.size)
        assertEquals(listOf("late", "pm"), b.days[0].tasks.map { it.id })
        assertEquals(WeekCell(ms(2026, 11, 8), 0, 1), b.days[1].cell)
        assertEquals(listOf("m1"), b.days[1].meetings.map { it.id })
        assertEquals(listOf("tue"), b.days[3].tasks.map { it.id })
        assertTrue(b.days[2].tasks.isEmpty() && b.days[2].meetings.isEmpty())
        assertEquals(1, b.later)
        assertEquals(1, b.nodate)
    }

    @Test fun moveToDayKeepsTheTimeOfDay() {
        assertEquals(ms(2026, 11, 10, 15, 20), moveToDay(ms(2026, 11, 7, 15, 20), ms(2026, 11, 10)))
        assertEquals(ms(2026, 11, 10, 9), moveToDay(null, ms(2026, 11, 10)))
        assertNull(moveToDay(ms(2026, 11, 10, 8), ms(2026, 11, 10)))
    }

    @Test fun rankedRowsKeepTheirDraggedOrder() {
        val rows =
            listOf(
                item("a", "open", 3),
                item("b", "open", 1, WORK, "rank" to 2),
                item("c", "open", 2, WORK, "rank" to 1)
            )
        assertEquals(listOf("c", "b", "a"), ranked(rows).map { it.id })
    }

    @Test fun nextNineSkipsTheWeekendForWork() {
        assertEquals(ms(2026, 11, 9, 9), nextNine(NOW, WORK))
        assertEquals(ms(2026, 11, 8, 9), nextNine(NOW, PERSONAL))
        assertEquals(ms(2026, 11, 9, 9), nextNine(ms(2026, 11, 6, 12), WORK))
        assertEquals(ms(2026, 11, 8, 9), nextNine(ms(2026, 11, 7, 23), PERSONAL))
        assertEquals(ms(2026, 11, 9, 9), snoozeLaterAt(ms(2026, 11, 8, 9), NOW, WORK))
        assertEquals(ms(2026, 11, 7, 19), SNOOZES.first { it.label == "Tonight" }.at(NOW, WORK))
        assertEquals(ms(2026, 11, 9, 9), SNOOZES.first { it.label == "Next week" }.at(NOW, WORK))
    }

    @Test fun readsTheDueTimeFromTypedText() {
        val w = parseWhen("call the bank tomorrow 9", NOW)!!
        assertEquals(ms(2026, 11, 8, 9), w.at)
        assertEquals("call the bank", stripWhen("call the bank tomorrow 9", w))
        assertEquals(ms(2026, 11, 7, 12, 30), parseWhen("lunch in 2 hours", NOW)!!.at)
        assertEquals(ms(2026, 11, 13, 14, 30), parseWhen("review fri at 14:30", NOW)!!.at)
        assertEquals(ms(2026, 11, 7, 19), parseWhen("plan this evening", NOW)!!.at)
        assertNull(parseWhen("plan today", NOW)!!.at)
        assertNull(parseWhen("buy milk", NOW))
        assertEquals(ms(2026, 11, 8, 9), parseWhen("call mum tomorrow", NOW)!!.at)
    }

    @Test fun tagsComeOutOfTheTitle() {
        assertEquals("call mum" to listOf("home", "errands"), takeTags("#home call mum #Errands"))
        assertEquals("plain" to emptyList<String>(), takeTags("plain"))
        assertEquals(listOf("a", "b"), tagList(" a  b "))
    }

    @Test fun repeatingTaskCreatesItsNextCopy() {
        val r = item("a", "open", ms(2026, 11, 6, 9), WORK, "text" to "Repeats: every monday 09:00")
        val next = nextRepeat(r, NOW, listOf(r))!!
        assertEquals(ms(2026, 11, 9, 9), next.at)
        assertNull(nextRepeat(item("b"), NOW, emptyList()))
        val copy = item(
            "c",
            "open",
            ms(2026, 11, 9, 9),
            WORK,
            "text" to "Repeats: every monday 09:00"
        ).copy(f = r.f + ("at" to JsonPrimitive(ms(2026, 11, 9, 9))))
        assertNull(nextRepeat(r, NOW, listOf(r, copy)))
        val p = parseRepeat("Water plants every friday 8", NOW)!!
        assertEquals("Water plants", p.title)
        assertEquals("Repeats: every friday 08:00", p.text)
        assertEquals(ms(2026, 11, 13, 8), p.at)
    }

    @Test fun overviewMeetingsPickTheNextOne() {
        fun meeting(
            id: String,
            start: Long,
            end: Long,
            profile: String = WORK
        ) = Row(
            "meetings",
            id,
            profile,
            f = SYNCED_FIELDS.getValue("meetings").associateWith {
                JsonNull as kotlinx.serialization.json.JsonElement
            } + ("title" to JsonPrimitive(id)) + ("starts_at" to JsonPrimitive(start)) +
                ("ends_at" to JsonPrimitive(end)) + ("people" to JsonPrimitive("[\"Kim\",\"Lee\"]"))
        )
        val ms1 = listOf(
            meeting("over", ms(2026, 11, 7, 8), ms(2026, 11, 7, 9)),
            meeting("live", ms(2026, 11, 7, 10), ms(2026, 11, 7, 11)),
            meeting("later", ms(2026, 11, 7, 14), ms(2026, 11, 7, 15)),
            meeting("block:x", ms(2026, 11, 7, 12), ms(2026, 11, 7, 13)),
            meeting("tomorrow", ms(2026, 11, 8, 9), ms(2026, 11, 8, 10)),
            meeting("p", ms(2026, 11, 7, 16), ms(2026, 11, 7, 17), PERSONAL),
        )
        val m = meetingsOf(ms1, WORK, NOW)
        assertEquals("live", m.next!!.id)
        assertEquals(listOf("over", "live", "later"), m.today.map { it.id })
        assertEquals("later", m.nextLater!!.id)
        assertEquals("Ends in 30 min", countdown(m.next!!, NOW))
        assertEquals("Starts in 3h 30m", countdown(m.nextLater!!, NOW))
        assertEquals("10:00 - 11:00", meetingMeta(m.next!!, NOW))
        assertTrue(meetingMeta(ms1[4], NOW).startsWith("Sun, 8 Nov, 09:00"))
        val yesterday = meeting("y", ms(2026, 11, 6, 9), ms(2026, 11, 6, 10))
        assertEquals("Fri, 6 Nov, 09:00 - 10:00", meetingMeta(yesterday, NOW))
        assertEquals("09:00 - 10:00", meetingMeta(yesterday, NOW, noDay = true))
        assertEquals("08:00 - 09:00", meetingMeta(ms1[0], NOW))
        assertEquals(4L, joinMinutes(meeting("j", NOW + 3 * 60_000 + 1, NOW + 9_000_000), NOW))
        assertNull(joinMinutes(m.nextLater!!, NOW))
        assertEquals("later", meetingsOf(ms1.filter { it.id != "live" }, WORK, NOW).next!!.id)
        val both = ms1 + meeting("later", ms(2026, 11, 7, 14), ms(2026, 11, 7, 15), PERSONAL)
        assertEquals(listOf("over", "live", "later", "p"), meetingsOf(both, null, NOW).today.map { it.id })
    }

    @Test fun parsedTaskDecodesTheHubReply() {
        val p = protocolJson.decodeFromString<ParsedTask>("""{"title":"Call the dentist","details":null,"at":null}""")
        assertEquals("Call the dentist", p.title)
        assertNull(p.details)
        assertNull(p.at)
        assertEquals(
            ms(2026, 11, 8, 9),
            protocolJson.decodeFromString<ParsedTask>(
                """{"title":"x","details":"about the crown","at":${ms(2026, 11, 8, 9)}}"""
            ).at
        )
    }

    private fun meeting(start: Long, end: Long) = Row(
        "meetings",
        "m",
        WORK,
        f = SYNCED_FIELDS.getValue("meetings").associateWith {
            JsonNull as kotlinx.serialization.json.JsonElement
        } + ("title" to JsonPrimitive("Sync")) + ("starts_at" to JsonPrimitive(start)) +
            ("ends_at" to JsonPrimitive(end))
    )

    @Test fun searchWikiAndJobsHonourAtPerson() {
        fun row(table: String, id: String, vararg v: Pair<String, Any?>) =
            Row(
                table,
                id,
                WORK,
                f = SYNCED_FIELDS.getValue(table).associateWith {
                    JsonNull as kotlinx.serialization.json.JsonElement
                } + v.map { (k, x) -> k to toJson(x) }
            )
        val st = CodexState(
            pages = listOf(row("pages", "p1", "title" to "Quokka plan"), row("pages", "p2", "title" to "Kari notes")),
            facts = listOf(
                row("facts", "k", "text" to "Kari ships quokka", "page_id" to "p1", "state" to "live"),
                row("facts", "q", "text" to "Quokka is late", "page_id" to "p1", "state" to "live")
            ),
            jobs = listOf(
                row("jobs", "jk", "name" to "Quokka digest", "prompt" to "Send to Kari"),
                row("jobs", "jq", "name" to "Quokka sync", "prompt" to "Ping Ola")
            ),
        )
        val both = searchAll(st, "@kari quokka", null)
        assertEquals(listOf("k"), both.wiki.map { it.row.id })
        assertEquals(listOf("jk"), both.jobs.map { it.row.id })
        val alone = searchAll(st, "@Kari", null)
        assertEquals(listOf("p2", "k"), alone.wiki.map { it.row.id })
        assertEquals(listOf("jk"), alone.jobs.map { it.row.id })
    }

    @Test fun transcriptHitsKeepLiveMeetingsOfTheProfileInHubOrder() {
        fun meeting(id: String, profile: String, vararg v: Pair<String, Any?>) =
            Row(
                "meetings",
                id,
                profile,
                f = SYNCED_FIELDS.getValue("meetings").associateWith {
                    JsonNull as kotlinx.serialization.json.JsonElement
                } + v.map { (k, x) -> k to toJson(x) }
            )
        val meetings =
            listOf(
                meeting("m1", WORK, "title" to "Standup", "starts_at" to NOW),
                meeting("m2", WORK),
                meeting("m3", PERSONAL, "title" to "Dentist"),
                meeting("m4", WORK, "title" to "Gone").copy(deleted = true)
            )
        val said =
            listOf(
                TranscriptHit(WORK, "m2", "…the budget"),
                TranscriptHit(WORK, "m1", "budget talk"),
                TranscriptHit(PERSONAL, "m3", "budget"),
                TranscriptHit(WORK, "m4", "budget"),
                TranscriptHit(WORK, "nope", "budget")
            )
        val hits = transcriptHits(meetings, said, WORK)
        assertEquals(listOf("m2", "m1"), hits.map { it.row.id })
        assertEquals(listOf("Untitled", "Standup"), hits.map { it.title })
        assertEquals("…the budget", hits[0].snippet)
        assertEquals("${dayLabel(NOW)} · budget talk", hits[1].snippet)
        assertEquals(3, transcriptHits(meetings, said, null).size)
        val met = meetings.map {
            if (it.id == "m1") meeting("m1", WORK, "title" to "Standup", "people" to "[\"Sam Berg\"]") else it
        }
        assertEquals(listOf("m1"), transcriptHits(met, said, null, listOf("sam")).map { it.row.id })
    }

    @Test fun codexPageKeysRoundTrip() {
        val pages = listOf(
            CodexPage.Overview,
            CodexPage.Tasks,
            CodexPage.Board,
            CodexPage.Search,
            CodexPage.Extra("wiki"),
            CodexPage.Tag("home"),
        )
        pages.forEach { assertEquals(it, CodexPage.of(it.key)) }
        assertEquals(CodexPage.Overview, CodexPage.of("gone"))
        assertEquals(CodexPage.Overview, CodexPage.of("goals"))
    }
}
