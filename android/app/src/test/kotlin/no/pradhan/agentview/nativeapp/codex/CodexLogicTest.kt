package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.ParsedTask
import no.pradhan.agentview.nativeapp.codex.meetings.countdown
import no.pradhan.agentview.nativeapp.codex.meetings.joinMinutes
import no.pradhan.agentview.nativeapp.codex.meetings.meetingMeta
import no.pradhan.agentview.nativeapp.codex.overview.GOAL
import no.pradhan.agentview.nativeapp.codex.overview.GoalTally
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.SyncScan
import no.pradhan.agentview.nativeapp.codex.overview.TranscriptHit
import no.pradhan.agentview.nativeapp.codex.overview.agentGroups
import no.pradhan.agentview.nativeapp.codex.overview.bad
import no.pradhan.agentview.nativeapp.codex.overview.calendarAccount
import no.pradhan.agentview.nativeapp.codex.overview.calendarFailText
import no.pradhan.agentview.nativeapp.codex.overview.doneCount
import no.pradhan.agentview.nativeapp.codex.overview.failedCalendars
import no.pradhan.agentview.nativeapp.codex.overview.goalHistory
import no.pradhan.agentview.nativeapp.codex.overview.goalNext
import no.pradhan.agentview.nativeapp.codex.overview.goalProgress
import no.pradhan.agentview.nativeapp.codex.overview.goalTasks
import no.pradhan.agentview.nativeapp.codex.overview.goalsLine
import no.pradhan.agentview.nativeapp.codex.overview.goalsOf
import no.pradhan.agentview.nativeapp.codex.overview.groupNeeds
import no.pradhan.agentview.nativeapp.codex.overview.meetingsOf
import no.pradhan.agentview.nativeapp.codex.overview.moveBlock
import no.pradhan.agentview.nativeapp.codex.overview.needsYou
import no.pradhan.agentview.nativeapp.codex.overview.overviewToday
import no.pradhan.agentview.nativeapp.codex.overview.saidOf
import no.pradhan.agentview.nativeapp.codex.overview.saidRoute
import no.pradhan.agentview.nativeapp.codex.overview.searchAll
import no.pradhan.agentview.nativeapp.codex.overview.snippet
import no.pradhan.agentview.nativeapp.codex.overview.todayDone
import no.pradhan.agentview.nativeapp.codex.overview.transcriptHits
import no.pradhan.agentview.nativeapp.codex.tasks.TASKS_LAYOUT
import no.pradhan.agentview.nativeapp.codex.tasks.WeekCell
import no.pradhan.agentview.nativeapp.codex.tasks.allClearText
import no.pradhan.agentview.nativeapp.codex.tasks.allTags
import no.pradhan.agentview.nativeapp.codex.tasks.boardRows
import no.pradhan.agentview.nativeapp.codex.tasks.hasOpenTasks
import no.pradhan.agentview.nativeapp.codex.tasks.meetingTitles
import no.pradhan.agentview.nativeapp.codex.tasks.nextRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.parseRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.ranked
import no.pradhan.agentview.nativeapp.codex.tasks.setTasksBoard
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.codex.tasks.stripTarget
import no.pradhan.agentview.nativeapp.codex.tasks.stripWeekday
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.codex.tasks.tagTasks
import no.pradhan.agentview.nativeapp.codex.tasks.takeTags
import no.pradhan.agentview.nativeapp.codex.tasks.taskDays
import no.pradhan.agentview.nativeapp.codex.tasks.taskOrigin
import no.pradhan.agentview.nativeapp.codex.tasks.tasksBoard
import no.pradhan.agentview.nativeapp.codex.wiki.newPage
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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

    @Test fun overviewIsEmptyWithoutOpenTasksInItsProfile() {
        val items =
            listOf(
                item("done", "done"),
                item("ask", "suggested"),
                item("gone").copy(deleted = true),
                item("cal", extra = *arrayOf("source" to "calendar")),
                item("home", profile = PERSONAL)
            )
        assertEquals(false, hasOpenTasks(items, WORK))
        assertEquals(true, hasOpenTasks(items, PERSONAL))
        assertEquals(true, hasOpenTasks(items, null))
        assertEquals(true, hasOpenTasks(items + item("later", at = ms(2026, 12, 1)), WORK))
    }

    @Test fun daysGroupByDateWithTodayFirst() {
        val items = listOf(
            item("pm", at = ms(2026, 11, 7, 15)),
            item("untimed"),
            item("t1", at = ms(2026, 11, 8, 16)),
            item("t2", at = ms(2026, 11, 8, 9)),
            item("tue", at = ms(2026, 11, 10, 9)),
            item("far", at = ms(2026, 11, 20, 9)),
        )
        val days = taskDays(split(items, null, NOW), NOW)
        assertEquals(listOf("Today", "Tomorrow", "Tue, 10 Nov", "Later", "No date"), days.map { it.label })
        assertEquals(listOf("pm"), days[0].rows.map { it.id })
        assertEquals(listOf("t2", "t1"), days[1].rows.map { it.id })
        assertNull(days[3].day)
        assertEquals("nodate", days[4].key)
        assertEquals(listOf("untimed"), days[4].rows.map { it.id })
    }

    @Test fun weekStripTapScrollsToTheDayElseTheNextGroup() {
        val items = listOf(item("pm", at = ms(2026, 11, 7, 15)), item("untimed"), item("tue", at = ms(2026, 11, 10, 9)))
        val days = taskDays(split(items, null, NOW), NOW)
        assertEquals("today", stripTarget(days, ms(2026, 11, 7)))
        assertEquals(ms(2026, 11, 10).toString(), stripTarget(days, ms(2026, 11, 8)))
        assertEquals("nodate", stripTarget(days, ms(2026, 11, 11)))
        assertNull(stripTarget(taskDays(split(emptyList(), null, NOW), NOW), ms(2026, 11, 8)))
        assertEquals("Today", stripWeekday(WeekCell(ms(2026, 11, 7), 0, 0), 0))
        assertEquals("Tue", stripWeekday(WeekCell(ms(2026, 11, 10), 0, 0), 3))
    }

    @Test fun tasksLayoutIsTheListUntilTheBoardIsPicked() {
        val kv = no.pradhan.agentview.nativeapp.net.FakeKv()
        assertFalse(tasksBoard(kv))
        setTasksBoard(kv, true)
        assertTrue(tasksBoard(kv))
        assertEquals("board", kv.map[TASKS_LAYOUT])
        setTasksBoard(kv, false)
        assertFalse(tasksBoard(kv))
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

    @Test fun undatedTasksDoNotCountAsDueToday() {
        val items =
            (1..6).map { item("u$it") } + item("t", at = ms(2026, 11, 7, 15)) + (1..13).map { item("d$it", "done") }
        val s = split(items, null, NOW)
        assertEquals("13 of 14 done", todayDone(s, NOW))
        assertEquals(6, taskDays(s, NOW).last().rows.size)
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

    @Test fun dueLabels() {
        assertEquals("2d late", dueText(item("a", at = ms(2026, 11, 5, 9)), NOW))
        assertEquals("1d late", dueText(item("a", at = ms(2026, 11, 6, 14)), NOW, inDay = true))
        assertEquals("tomorrow morning", dueText(item("a", at = ms(2026, 11, 8, 9)), NOW))
        assertNull(dueText(item("a", at = ms(2026, 11, 8, 9)), NOW, inDay = true))
        assertEquals("14:30", dueText(item("a", at = ms(2026, 11, 8, 14, 30)), NOW, inDay = true))
        assertEquals("this evening", dueText(item("a", at = ms(2026, 11, 7, 19)), NOW))
        assertEquals("Tue 14:30", dueText(item("a", at = ms(2026, 11, 10, 14, 30)), NOW))
        assertEquals("20 Nov", dueText(item("a", at = ms(2026, 11, 20, 14)), NOW))
        assertNull(dueText(item("a", "done", at = ms(2026, 11, 5, 9)), NOW))
        assertNull(dueText(item("a"), NOW))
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

    @Test fun snoozeChoicesHideTonightFromSevenInTheEvening() {
        assertEquals(
            listOf(
                "In 1 hour",
                "In 3 hours",
                "Tonight",
                "Tomorrow",
                "Next week"
            ),
            snoozeChoices(ms(2026, 11, 7, 18, 59)).map {
                it.label
            }
        )
        assertEquals(
            listOf(
                "In 1 hour",
                "In 3 hours",
                "Tomorrow",
                "Next week"
            ),
            snoozeChoices(ms(2026, 11, 7, 19)).map {
                it.label
            }
        )
    }

    @Test fun moveToTodayKeepsTheTimeOfDay() {
        assertEquals(ms(2026, 11, 7, 15), todayAt(ms(2026, 11, 3, 15), NOW))
        assertEquals(NOW, todayAt(ms(2026, 11, 3, 8), NOW))
    }

    @Test fun moveToTodayTextNamesOneRow() {
        assertEquals("Moved to Today", movedToTodayText(1))
        assertEquals("Moved 3 to Today", movedToTodayText(3))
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

    @Test fun tagPageListsOpenTasksByDue() {
        val items =
            listOf(
                item("a", "open", 5, WORK, "tags" to "home x"),
                item("b", "open", 2, WORK, "tags" to "Home"),
                item("c", "done", null, WORK, "tags" to "home"),
                item("d", "open", null, WORK, "tags" to "homework")
            )
        assertEquals(listOf("b", "a"), tagTasks(items, "home").map { it.id })
        assertEquals(
            listOf("home", "x", "homework"),
            allTags(items, null).sortedBy {
                listOf("home", "x", "homework").indexOf(it)
            }
        )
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

    @Test fun goalsGroupByWeekWithProgress() {
        val monday = ms(2026, 11, 2)
        val g = item("g1", GOAL, monday)
        val next = item("g2", GOAL, ms(2026, 11, 9))
        val old = item("g3", GOAL, ms(2026, 10, 26))
        val items =
            listOf(
                g,
                next,
                old,
                item("t1", "open", null, WORK, "goal" to "g1"),
                item("t2", "done", null, WORK, "goal" to "g1"),
                item("t3", "dismissed", null, WORK, "goal" to "g1")
            )
        assertEquals(listOf("Next week", "This week", "Last week"), goalHistory(items, NOW).map { it.label })
        assertEquals(2, goalProgress(items, g).total)
        assertEquals(1, goalProgress(items, g).done)
        assertEquals(goalTasks(items, g).first { it.status == "open" }.title, goalNext(items, g))
        assertNull(goalNext(listOf(g, item("t2", "done", null, WORK, "goal" to "g1")), g))
        assertEquals(
            "Call Ana",
            goalNext(
                listOf(
                    g,
                    item("t4", "open", null, WORK, "goal" to "g1", "title" to null, "text" to "Call Ana\nabout beta")
                ),
                g
            )
        )
        assertEquals(
            "Untitled",
            goalNext(listOf(g, item("t5", "open", null, WORK, "goal" to "g1", "title" to "  ")), g)
        )
        assertEquals(
            "Plan launch",
            goalNext(listOf(g, item("t6", "open", null, WORK, "goal" to "g1", "title" to "Plan launch")), g)
        )
        assertEquals(listOf("t1", "t2"), goalTasks(items, g).map { it.id })
        assertEquals(listOf("g1"), goalsOf(items, NOW).map { it.id })
        assertNull(moveBlock(items, g, NOW))
        assertNotNull(moveBlock(items + next.copy(id = "g4", f = next.f + ("title" to g.f.getValue("title"))), g, NOW))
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
        assertEquals("10:00 - 11:00 · 2 people", meetingMeta(m.next!!, NOW))
        assertTrue(meetingMeta(ms1[4], NOW).startsWith("Sun, 8 Nov, 09:00"))
        val yesterday = meeting("y", ms(2026, 11, 6, 9), ms(2026, 11, 6, 10))
        assertEquals("Fri, 6 Nov, 09:00 - 10:00 · 2 people", meetingMeta(yesterday, NOW))
        assertEquals("09:00 - 10:00 · 2 people", meetingMeta(yesterday, NOW, noDay = true))
        assertEquals("08:00 - 09:00 · 2 people", meetingMeta(ms1[0], NOW))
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

    @Test fun needsYouLeavesTasksOutAndRanksOnce() {
        val overdue = (1..3).map { item("o$it", at = ms(2026, 11, 5, 9)) }
        val ask = item("ask", "suggested")
        assertEquals(emptyList<Need>(), needsYou(overdue + ask, emptyList(), emptyList(), null, NOW))
        val chat =
            Row(
                "chats",
                "c",
                WORK,
                f = mapOf(
                    "name" to JsonPrimitive("Kim"),
                    "kind" to JsonPrimitive("dm"),
                    "waiting" to JsonPrimitive(1),
                    "last_at" to JsonPrimitive(NOW)
                )
            )
        assertEquals(
            listOf(
                "Dm"
            ),
            needsYou(
                listOf(ask),
                emptyList(),
                listOf(chat, chat.copy(f = chat.f + ("waiting" to JsonNull))),
                null,
                NOW
            ).map {
                it::class.simpleName
            }
        )
    }

    @Test fun overdueFoldsAtThreeInTheTodayList() {
        val late = (1..3).map { item("o$it", at = ms(2026, 11, 5, 9)) }
        val today = item("a", at = ms(2026, 11, 7, 15))
        val three = overviewToday(split(late + today, null, NOW), emptyList(), NOW).entries
        assertEquals(3, three[0].keys.size)
        assertEquals(1, three.size)
        val two = overviewToday(
            split(late.take(2) + today + item("c", at = ms(2026, 11, 7, 16)), null, NOW),
            listOf(meeting(ms(2026, 11, 7, 11), ms(2026, 11, 7, 12))),
            NOW
        ).entries
        assertEquals(listOf("late", "late", "task"), two.map { it.kind })
    }

    @Test fun aJustEndedMeetingIsOneRowWithItsOpenActions() {
        val m =
            Row(
                "meetings",
                "m",
                WORK,
                f = SYNCED_FIELDS.getValue("meetings").associateWith {
                    JsonNull as kotlinx.serialization.json.JsonElement
                } + ("title" to JsonPrimitive("Sync")) + ("starts_at" to JsonPrimitive(ms(2026, 11, 7, 8))) +
                    ("ends_at" to JsonPrimitive(ms(2026, 11, 7, 9)))
            )
        val items =
            listOf(
                item("a", "open", null, WORK, "meeting_id" to "m"),
                item("b", "open", null, WORK, "meeting_id" to "m"),
                item("d", "open", null, WORK, "meeting_id" to "m"),
                item("c", "done", null, WORK, "meeting_id" to "m")
            )
        val needs = needsYou(items, listOf(m), emptyList(), null, NOW)
        val ended = needs.filterIsInstance<Need.JustEnded>()
        assertEquals(1, needs.size)
        assertEquals(listOf("a", "b", "d"), ended.single().actions.map { it.id })
        assertTrue(needsYou(items.filter { it.id == "c" }, listOf(m), emptyList(), null, NOW).isEmpty())
        assertEquals(listOf("Asks", "Meetings"), groupNeeds(listOf(Need.Wiki(1)) + ended).map { it.first })
    }

    private fun titled(id: String, start: Long, title: String?) = Row(
        "meetings",
        id,
        WORK,
        f = SYNCED_FIELDS.getValue("meetings").associateWith {
            JsonNull as kotlinx.serialization.json.JsonElement
        } + ("title" to (title?.let { JsonPrimitive(it) } ?: JsonNull)) + ("starts_at" to JsonPrimitive(start))
    )

    @Test fun allClearNamesTheFirstMeetingAfterNow() {
        val two = titled("a", ms(2026, 11, 7, 14), "Design review")
        val four = titled("b", ms(2026, 11, 7, 16), "Retro")
        assertEquals("All clear. Next: 14:00 Design review", allClearText(listOf(two, four), NOW))
        assertEquals("All clear. Next: 14:00 Design review", allClearText(listOf(four, two), NOW))
        val running = titled("r", ms(2026, 11, 7, 10), "Standup")
        assertEquals(
            "All clear. Next: tomorrow 11:00 Plan",
            allClearText(listOf(running, titled("t", ms(2026, 11, 8, 11), "Plan")), NOW)
        )
        assertEquals(
            "All clear. Next: 14:00 Untitled",
            allClearText(listOf(titled("n", ms(2026, 11, 7, 14), null)), NOW)
        )
        assertEquals("All clear. Next: 14:00 Untitled", allClearText(listOf(titled("e", ms(2026, 11, 7, 14), "")), NOW))
        assertEquals(
            "All clear. Next: 14:00 Untitled",
            allClearText(listOf(titled("s", ms(2026, 11, 7, 14), "  ")), NOW)
        )
        assertEquals(
            "All clear. Next: 14:00 Sync",
            allClearText(listOf(titled("p", ms(2026, 11, 7, 14), " Sync ")), NOW)
        )
        assertEquals("All clear", allClearText(listOf(running), NOW))
        assertEquals("All clear", allClearText(emptyList(), NOW))
    }

    @Test fun meetingTitlesNameAnUntitledMeetingUntitled() {
        val titles = meetingTitles(listOf(titled("a", NOW, null), titled("b", NOW, "  "), titled("c", NOW, "Sync")))
        assertEquals("Untitled", titles("$WORK:a"))
        assertEquals("Untitled", titles("$WORK:b"))
        assertEquals("Sync", titles("$WORK:c"))
        assertNull(titles("$WORK:x"))
        assertEquals("Untitled", taskOrigin("$WORK:a", null, null, titles))
    }

    @Test fun allClearShowsAMeetingByClockTime() {
        val ten = ms(2026, 11, 7, 10)
        assertEquals(
            "All clear. Next: tomorrow 09:00 Standup",
            allClearText(listOf(titled("s", ms(2026, 11, 8, 9), "Standup")), ten)
        )
        assertEquals(
            "All clear. Next: 18:00 Review",
            allClearText(listOf(titled("r", ms(2026, 11, 7, 18), "Review")), ten)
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

    @Test fun upNextTaskIsTheNextTimedTaskAndLeadsUnlessAMeetingIsSoon() {
        val items =
            listOf(
                item("a", at = ms(2026, 11, 7, 9)),
                item("b", at = ms(2026, 11, 7, 15)),
                item("late", at = ms(2026, 11, 6, 9))
            )
        val s = split(items, null, NOW)
        val t = overviewToday(s, emptyList(), NOW)
        assertEquals("b", t.upNextTask!!.id)
        assertTrue(t.taskFirst)
        assertEquals(listOf("a"), t.todo.map { it.id })
        assertEquals("1 of 4 done", todayDone(split(items + item("d", "done"), null, NOW), NOW))
        val soon = overviewToday(s, listOf(meeting(ms(2026, 11, 7, 11), ms(2026, 11, 7, 12))), NOW)
        assertEquals("b", soon.upNextTask!!.id)
        assertFalse(soon.taskFirst)
        assertTrue(overviewToday(s, listOf(meeting(ms(2026, 11, 7, 13), ms(2026, 11, 7, 14))), NOW).taskFirst)
        assertEquals("2 of 5 done", doneCount(2, 3))
        assertNull(doneCount(0, 3))
    }

    @Test fun upNextLeadsWithAnUndatedTaskWhenNoTimedTaskIsLeft() {
        val s = split(listOf(item("a", at = ms(2026, 11, 7, 9)), item("u1"), item("u2")), null, NOW)
        val t = overviewToday(s, emptyList(), NOW)
        assertEquals("u1", t.upNextTask!!.id)
        assertTrue(t.taskFirst)
        assertEquals(listOf("u2", "a"), t.todo.map { it.id })
        assertFalse(overviewToday(s, listOf(meeting(ms(2026, 11, 7, 11), ms(2026, 11, 7, 12))), NOW).taskFirst)
        assertEquals(ms(2026, 11, 7, 9), nineToday(NOW))
    }

    @Test fun askTextListsOpenItemsAndTheProfileHint() {
        val text =
            askText(
                "What is due?",
                WORK,
                listOf(item("a", "open", ms(2026, 11, 8, 14, 30), WORK, "source" to "slack"), item("b", "done")),
                now = NOW
            )
        assertTrue(text.startsWith("What is due?\n\nMy open items in Codex:\n- [work] task a (slack, due Sun 14:30)"))
        assertFalse(text.contains("task b"))
        assertTrue(text.contains("Use my Slack, Calendar, Gmail and Linear connectors"))
        assertTrue(
            askText("Plan", PERSONAL, emptyList(), now = NOW).contains("No personal meetings in the next 3 days.")
        )
    }

    @Test fun askTextNamesAnUntitledTaskByItsShownTitle() {
        val text =
            askText(
                "what next",
                WORK,
                listOf(
                    item("a", "open", null, WORK, "title" to null, "text" to "Draft the Q3 memo\nfor Kim"),
                    item("b", "open", null, WORK, "title" to "  ")
                ),
                now = NOW
            )
        assertTrue(text.contains("- [work] Draft the Q3 memo\n"))
        assertTrue(text.contains("- [work] Untitled"))
        assertFalse(text.contains("(untitled)"))
    }

    @Test fun askInKeepsOnlyTheProfilesItems() {
        val text =
            askIn(
                CodexState(items = listOf(item("w", profile = WORK), item("p", profile = PERSONAL))),
                "Help",
                PERSONAL
            )
        assertTrue(text.contains("task p"))
        assertFalse(text.contains("task w"))
    }

    @Test fun searchHitsEveryWord() {
        val items =
            listOf(
                item("a", "open", null, WORK, "text" to "pay the invoice today"),
                item("b", "dismissed", null, WORK, "text" to "pay invoice"),
                item("c", GOAL, null, WORK, "text" to "pay invoice")
            )
        val hits = searchAll(CodexState(items = items), "Invoice PAY", null)
        assertEquals(listOf("a"), hits.tasks.map { it.row.id })
        assertEquals("pay the invoice today", hits.tasks[0].snippet)
        assertEquals(0, searchAll(CodexState(items = items), "  ", null).total)
    }

    @Test fun searchRanksTaskHitsWithTheSharedTaskSearch() {
        val items =
            listOf(
                item("d", "done", null, WORK, "title" to "Budget done"),
                item("n", "note", null, WORK, "title" to "Budget note"),
                item("o", "open", null, WORK, "title" to "Plan", "tags" to "#budget"),
                item("t", "open", null, WORK, "title" to "Budget open")
            )
        assertEquals(
            listOf("t", "o", "n", "d"),
            searchAll(CodexState(items = items), "budget", null).tasks.map { it.row.id }
        )
    }

    @Test fun searchFindsMeetingsWithAnAtPersonAttendee() {
        fun meeting(
            id: String,
            title: String,
            people: String
        ) = Row(
            "meetings",
            id,
            WORK,
            f = SYNCED_FIELDS.getValue("meetings").associateWith {
                JsonNull as kotlinx.serialization.json.JsonElement
            } + ("title" to JsonPrimitive(title)) + ("people" to JsonPrimitive(people))
        )
        val st =
            CodexState(
                meetings = listOf(
                    meeting("b", "Budget review", "[\"Mira Holm\",\"Sam\"]"),
                    meeting("h", "Hiring sync", "[\"Sam\"]")
                )
            )
        assertEquals(listOf("b"), searchAll(st, "@mira", null).meetings.map { it.row.id })
        assertEquals(listOf("h"), searchAll(st, "@sam hiring", null).meetings.map { it.row.id })
    }

    @Test fun searchTitlesUntitledMeetingHitsUntitled() {
        fun meeting(
            id: String,
            vararg v: Pair<String, Any?>
        ) = Row(
            "meetings",
            id,
            WORK,
            f = SYNCED_FIELDS.getValue("meetings").associateWith {
                JsonNull as kotlinx.serialization.json.JsonElement
            } + v.map { (k, x) -> k to toJson(x) }
        )
        val st =
            CodexState(
                meetings = listOf(
                    meeting("n", "summary" to "budget review notes"),
                    meeting("b", "title" to "  ", "summary" to "budget again")
                )
            )
        assertEquals(listOf("Untitled", "Untitled"), searchAll(st, "budget", null).meetings.map { it.title })
    }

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

    @Test fun searchFindsWikiPagesClaimsAndJobsOfTheProfile() {
        fun row(table: String, id: String, profile: String, vararg v: Pair<String, Any?>) =
            Row(
                table,
                id,
                profile,
                f = SYNCED_FIELDS.getValue(table).associateWith {
                    JsonNull as kotlinx.serialization.json.JsonElement
                } + v.map { (k, x) -> k to toJson(x) }
            )
        val st = CodexState(
            pages = listOf(
                row("pages", "p1", WORK, "title" to "Roadmap", "summary" to "What ships when on the roadmap"),
                row("pages", "p2", PERSONAL, "title" to "Roadmap at home")
            ),
            facts = listOf(
                row(
                    "facts",
                    "f1",
                    WORK,
                    "text" to "The roadmap is set each quarter",
                    "page_id" to "p1",
                    "state" to "live"
                )
            ),
            jobs = listOf(
                row("jobs", "j1", WORK, "name" to "Weekly digest", "prompt" to "Sum up the roadmap changes"),
                row("jobs", "j2", WORK, "prompt" to "roadmap check"),
                row("jobs", "j3", PERSONAL, "name" to "Roadmap at home"),
            ).plus(row("jobs", "j4", WORK, "name" to "Old roadmap").copy(deleted = true)),
        )
        val hits = searchAll(st, "roadmap", WORK)
        assertEquals(listOf("p1", "f1"), hits.wiki.map { it.row.id })
        assertEquals(listOf("Roadmap", "The roadmap is set each quarter"), hits.wiki.map { it.title })
        assertEquals("", hits.wiki[0].snippet)
        assertEquals(listOf("wiki:$WORK:p1", "wiki:$WORK:p1#f1"), hits.wiki.map { it.route })
        assertEquals(listOf("j2", "j1"), hits.jobs.map { it.row.id })
        assertEquals(listOf("Untitled job", "Weekly digest"), hits.jobs.map { it.title })
        assertEquals("Sum up the roadmap changes", hits.jobs[1].snippet)
        assertEquals("job:$WORK:j1", hits.jobs[1].route)
        assertEquals(4, hits.total)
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

    @Test fun transcriptHitOpensTheMeetingSearchedForTheQuery() {
        val r = saidRoute("work:cal:1", " budget plan ")
        assertEquals("meeting:work:cal:1#said=budget plan", r)
        assertEquals("budget plan", saidOf(r))
        assertEquals("meeting:work:cal:1", saidRoute("work:cal:1", "  "))
        assertEquals(null, saidOf("meeting:work:cal:1#notes"))
        assertEquals(null, saidOf("meeting:work:cal:1"))
    }

    @Test fun newPageIsALiveDirtyPageInItsSection() {
        val p = newPage("  Roadmap ", "Pages", 3, PERSONAL, NOW)!!
        assertEquals("Roadmap", p.title)
        assertEquals("Pages", p.str("section"))
        assertEquals(3L, p.long("sort"))
        assertEquals(PERSONAL, p.profile)
        assertTrue(p.dirty)
        assertEquals(listOf(p), liveRows(listOf(p)))
        assertNull(newPage("  ", "Pages", 1, WORK, NOW))
    }

    @Test fun agentGroupsPutInputBeforeWorkingAndSkipStalledAndShown() {
        val live =
            listOf(
                LiveChat("a", running = true),
                LiveChat("b", pending = 1),
                LiveChat("c", running = true, stalled = true),
                LiveChat("d"),
                LiveChat("e", failed = true),
                LiveChat("f", running = true)
            )
        assertEquals(
            listOf(
                "Needs input" to listOf("b"),
                "Working" to listOf("a")
            ),
            agentGroups(live, emptyMap(), "f").map { (g, c) ->
                g.label to c.map {
                    it.id
                }
            }
        )
    }

    @Test fun deletesOnSwipePastTheThreshold() {
        assertTrue(deletesOnSwipe(-56f, 100f))
        assertFalse(deletesOnSwipe(-55f, 100f))
        assertFalse(deletesOnSwipe(80f, 100f))
    }

    @Test fun calendarBannerShowsFailedOrStalledCalendarScansOnly() {
        val scans = listOf(
            SyncScan("calendar:work", ok = 5, error = "x", failed = 9),
            SyncScan("calendar:personal", ok = 5, stalled = 9),
            SyncScan("calendar:old", ok = 9, error = "x", failed = 5),
            SyncScan("calendar:none", missing = true, error = "x"),
            SyncScan("slack", error = "x", failed = 9),
        )
        val bad = failedCalendars(scans)
        assertEquals(listOf("calendar:work", "calendar:personal"), bad.map { it.scan })
        assertEquals(
            listOf("Calendar sync failed (work)", "Calendar sync failed (personal)"),
            bad.map {
                calendarFailText(it, bad.size)
            }
        )
        assertEquals("Calendar sync failed", calendarFailText(bad[0], 1))
        assertEquals(listOf("alt", "main"), bad.map { calendarAccount(it) })
    }

    @Test fun goalsLineSumsUpTheWeek() {
        assertEquals(
            "1 of 3 done",
            goalsLine(listOf(GoalTally(2, 2, false), GoalTally(0, 3, false), GoalTally(0, 0, false)))
        )
        assertEquals("At risk · 0 of 2 done", goalsLine(listOf(GoalTally(1, 2, true), GoalTally(0, 1, false))))
    }

    @Test fun codexPageKeysRoundTrip() {
        val pages = listOf(
            CodexPage.Overview,
            CodexPage.Tasks,
            CodexPage.Goals,
            CodexPage.Search,
            CodexPage.Extra("wiki"),
            CodexPage.Tag("home"),
        )
        pages.forEach { assertEquals(it, CodexPage.of(it.key)) }
        assertEquals(CodexPage.Overview, CodexPage.of("gone"))
    }
}
