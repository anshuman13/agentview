package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.LiveChat
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset

private fun at(day: Int, hour: Int, minute: Int = 0) =
    LocalDateTime.of(2026, 12, day, hour, minute).toInstant(ZoneOffset.UTC).toEpochMilli()

private val NOW = at(22, 15)

private fun row(table: String, id: String, vararg f: Pair<String, Any>) = Row(
    table,
    id,
    WORK,
    f = f.associate { (k, v) -> k to if (v is Number) JsonPrimitive(v) else JsonPrimitive(v.toString()) }
)

private fun job(id: String, schedule: String, enabled: Int, vararg f: Pair<String, Any>) =
    row("jobs", id, "name" to id, "schedule" to schedule, "enabled" to enabled, "prompt" to "Look", *f)

private fun run(job: String, started: Long, status: String = "ok") =
    row("runs", "run-$job", "job_id" to job, "started_at" to started, "status" to status)

class RoutinesLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun groups(
        jobs: List<Row>,
        runs: List<Row> = emptyList(),
        crons: List<ChatCron> = emptyList(),
        live: List<LiveChat> = emptyList()
    ) = routineGroups(jobsOf(jobs, null), runsByJob(runs), crons, openChats(live), NOW)

    @Test fun onlyOneOffsThatAreOverAreFinished() {
        val g = groups(
            listOf(
                job("weekly", "weekly mon 08:00", 0),
                job("digest", "daily 08:00", 1, "next_run_at" to at(23, 8)),
                job("ahead", "once 2026-12-24 08:00", 1, "next_run_at" to at(24, 8)),
                job("ahead off", "once 2026-12-24 08:00", 0),
                job("old", "once 2026-12-20 08:00", 0),
                job("quiet", "once 2026-12-21 08:00", 0),
                job("again", "once 2026-12-20 08:00", 0, "next_run_at" to NOW),
                job("asked", "", 0),
                job("asked now", "", 0),
                job("new", "", 0)
            ),
            listOf(
                run("weekly", at(21, 8)),
                run("ahead off", at(22, 9)),
                run("old", at(20, 8)),
                run("asked", at(22, 14)),
                run("asked now", at(22, 14, 59), "running")
            )
        )
        assertEquals(
            listOf("again", "ahead", "asked now", "digest"),
            g.routines.map { it.id }
        )
        assertEquals(listOf("ahead off", "new", "weekly", "asked", "quiet", "old"), g.folded.map { it.id })
    }

    @Test fun failedRoutinesComeFirst() {
        fun failed(job: String, at: Long) =
            row("runs", "f-$job", "job_id" to job, "started_at" to at, "finished_at" to at, "status" to "error")
        val g = groups(
            listOf(
                job("a", "daily 08:00", 1),
                job("b", "daily 08:00", 1),
                job("c", "once 2026-12-22 08:00", 0),
                job("off", "daily 08:00", 0),
                job("old", "once 2026-12-20 08:00", 0)
            ),
            listOf(run("a", at(22, 8)), failed("b", at(20, 8)), failed("c", at(22, 8)), failed("off", at(22, 8))) +
                failed("old", at(20, 8))
        )
        assertEquals(listOf("b", "c", "a"), g.routines.map { it.id })
        assertEquals(listOf("off", "old"), g.folded.map { it.id })
    }

    @Test fun aRowSaysWhyItFailedAndWhenItRuns() {
        fun line(j: Row, vararg runs: Row) = routineLine(j, runs.toList(), emptyList(), NOW)
        val next = "next_run_at" to at(23, 8)
        val error = row("runs", "r", "job_id" to "a", "status" to "error", "output" to "Could not start\nmore")
        val daily = job("a", "daily 08:00", 1, next)
        assertEquals(RoutineLine(JobState.Failed, "Next tomorrow 08:00 · Could not start"), line(daily, error))
        assertEquals(RoutineLine(null, "Every day 08:00"), line(daily))
        val blank = job("a", "daily 08:00", 1, next, "prompt" to "")
        assertEquals(RoutineLine(null, "Every day 08:00 · No prompt, does not run"), line(blank))
        // The next run shows only when the words do not say it.
        val odd = job("a", "0 8 1 1,7 *", 1, next)
        assertEquals(RoutineLine(null, "Custom schedule · Next tomorrow 08:00"), line(odd))
        assertEquals(RoutineLine(JobState.Off, "Every day 08:00"), line(job("a", "daily 08:00", 0)))
        assertEquals(RoutineLine(JobState.Queued, "Starts soon"), line(job("a", "", 1, "next_run_at" to NOW)))
    }

    @Test fun timersOfOpenChatsComeByTheirNextRun() {
        val live = listOf(
            LiveChat("1", "Fix login", sessionId = "s1"),
            LiveChat("2", "Beta rollout", sessionId = "s2"),
            LiveChat("3", "Not saved yet")
        )
        val crons = listOf(
            ChatCron("1", "no time"),
            ChatCron("1", "later", next = at(22, 18)),
            ChatCron("2", "same", next = at(22, 18)),
            ChatCron("1", "soon", next = at(22, 16)),
            ChatCron("3", "cannot open", next = at(22, 16)),
            ChatCron("gone", "closed", next = at(22, 16))
        )
        val g = groups(emptyList(), crons = crons, live = live)
        assertEquals(listOf("soon", "same", "later", "no time"), g.inChats.map { it.cron.text })
        assertEquals(listOf("s1", "s2", "s1", "s1"), g.inChats.map { it.chat.session })
    }

    @Test fun theLinesSayWhenAndWhat() {
        assertEquals("Next today 15:05 · Check", timerLine(ChatCron("1", "Check", true, at(22, 15, 5)), NOW))
        assertEquals("Once tomorrow 09:00 · Check", timerLine(ChatCron("1", "Check", false, at(23, 9)), NOW))
        assertEquals("Due now · Check", timerLine(ChatCron("1", "Check", true, NOW), NOW))
        assertEquals("Check", timerLine(ChatCron("1", "Check"), NOW))
        val once = job("a", "once 2026-12-21 08:00", 0)
        assertEquals("Ran yesterday 08:00", finishedLine(once, listOf(run("a", at(21, 8))), NOW))
        assertEquals(describeSchedule("once 2026-12-21 08:00"), finishedLine(once, emptyList(), NOW))
    }
}
