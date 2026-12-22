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
    row("jobs", id, "name" to id, "schedule" to schedule, "enabled" to enabled, *f)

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
            listOf("again", "ahead", "ahead off", "asked now", "digest", "new", "weekly"),
            g.routines.map { it.id }
        )
        assertEquals(listOf("asked", "quiet", "old"), g.finished.map { it.id })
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
