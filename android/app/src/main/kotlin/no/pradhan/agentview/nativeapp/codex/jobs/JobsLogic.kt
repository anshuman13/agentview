package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.serialization.json.JsonNull
import no.pradhan.agentview.nativeapp.chat.composer.ACCOUNT_LABEL
import no.pradhan.agentview.nativeapp.chat.composer.toolId
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.edited
import no.pradhan.agentview.nativeapp.codex.overview.SyncPaused
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.codex.ymd
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.net.unbilledText
import java.util.UUID

// Jobs of web/src/hub/jobs/schedule.tsx: how a schedule reads, and the state a job shows.

val DAY_NAMES = listOf("Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays")
val DAYS = listOf("sun", "mon", "tue", "wed", "thu", "fri", "sat")
private val SCHEDULE = Regex(
    "^(hourly|daily|weekdays|weekly)(?: (sun|mon|tue|wed|thu|fri|sat))?(?: (\\d{1,2}:\\d{2}))?$"
)

class Schedule(val kind: String, val day: String, val time: String)

// The regex group of a schedule's time, padded to "HH:mm".
private const val TIME_GROUP = 3
private const val CLOCK_CHARS = 5

// parseSchedule and scheduleOf of web/src/hub/jobs/schedule.tsx; shared/fixtures/job-schedule.json holds the cases. A
// cron line or a one-off is "custom".
fun parseSchedule(s: String?): Schedule {
    val t = (s ?: "").trim().lowercase()
    val m = SCHEDULE.find(t)
    return Schedule(
        m?.groupValues?.get(1) ?: if (t.isNotEmpty()) "custom" else "weekdays",
        m?.groupValues?.get(2)?.ifEmpty { null } ?: "mon",
        m?.groupValues?.get(TIME_GROUP)?.ifEmpty { null }?.padStart(CLOCK_CHARS, '0') ?: "08:00"
    )
}

fun scheduleOf(kind: String, day: String, time: String) = when (kind) {
    "hourly" -> "hourly"
    "weekly" -> "weekly $day $time"
    else -> "$kind $time"
}

fun describeSchedule(s: String?): String {
    val t = (s ?: "").trim().lowercase()
    val m = SCHEDULE.find(t)
    if (m == null) {
        val once = Regex("^once (\\S+) (\\S+)$", RegexOption.IGNORE_CASE).find((s ?: "").trim())
        if (once != null) {
            val day = runCatching {
                java.time.LocalDate.parse(
                    once.groupValues[1]
                ).atStartOfDay(codexZone).toInstant().toEpochMilli()
            }.getOrNull()
            return "Once, ${day?.let { weekdayDate(it) } ?: once.groupValues[1]} at ${once.groupValues[2]}"
        }
        return if (t.isEmpty()) "Weekdays at 08:00" else "Cron ${(s ?: "").trim()}"
    }
    val kind = m.groupValues[1]
    val time = m.groupValues[TIME_GROUP].ifEmpty { "08:00" }.padStart(CLOCK_CHARS, '0')
    return when (kind) {
        "hourly" -> "Every hour"
        "daily" -> "Every day at $time"
        "weekdays" -> "Weekdays at $time"
        else -> "${DAY_NAMES[DAYS.indexOf(m.groupValues[2].ifEmpty { "mon" })]} at $time"
    }
}

class JobPreset(val name: String, val schedule: String, val prompt: String)

// web/src/hub/tasks/data/presets.ts; shared/fixtures/new-job.json holds the text.
val WEEKLY_DIGEST = JobPreset(
    "Weekly digest",
    "weekly fri 16:00",
    "Use mcp__agentview__data_find to read this past week: meetings (with their summary and decisions) and items " +
        "(tasks opened, tasks done, and tasks still open). Write a digest with these sections: Meetings this week, " +
        "Decisions, Tasks opened, Tasks closed, Stale tasks (open over 14 days). Keep each section to a few short " +
        "lines and skip a section that has nothing. Save it with mcp__agentview__data_write as a new item with " +
        "status note and the title \"Weekly digest\".",
)

val MORNING_BRIEFING = JobPreset(
    "Morning briefing",
    "weekdays 07:30",
    "Use mcp__agentview__data_find to read today's meetings and my open tasks that are due today or overdue. " +
        "Write a short briefing with these sections: Meetings today (time and title), Due today, Overdue. " +
        "Skip a section that has nothing. Send it to me with notify.",
)

val PR_REVIEW_DIGEST = JobPreset(
    "PR review digest",
    "weekdays 08:00",
    "List the open pull requests that wait on my review and the ones I opened that have new review comments, " +
        "using the GitHub tools this job allows. For each one give the repo, the title, the author and how long " +
        "it has waited, oldest first. Add a task for each pull request that waited over 2 days. Send me the list " +
        "with notify, or reply NOTHING NEW when there is none.",
)

val DEPENDENCY_CHECK = JobPreset(
    "Dependency check",
    "weekly mon 09:00",
    "Check the repo for outdated and vulnerable dependencies with its package manager's own commands (for " +
        "example bun outdated, npm audit or pip list --outdated). List the security fixes first, then major " +
        "version updates, each with the current and latest version. Do not change any files. Reply NOTHING NEW " +
        "when everything is up to date.",
)

val JOB_PRESETS = mapOf(
    "weekly-digest" to WEEKLY_DIGEST,
    "morning-briefing" to MORNING_BRIEFING,
    "pr-review-digest" to PR_REVIEW_DIGEST,
    "dependency-check" to DEPENDENCY_CHECK
)

// newJob of web/src/hub/jobs/schedule.tsx: the preset's name, schedule and prompt, else a blank weekday 08:00 job.
fun newJob(profile: String, preset: JobPreset?, now: Long, id: String = UUID.randomUUID().toString()): Row {
    val blank = Row("jobs", id, profile, updatedAt = now, f = SYNCED_FIELDS.getValue("jobs").associateWith { JsonNull })
    return edited(
        blank,
        mapOf(
            "name" to (preset?.name ?: "New job"),
            "schedule" to (preset?.schedule ?: "weekdays 08:00"),
            "prompt" to (preset?.prompt ?: ""),
            "enabled" to 1
        ),
        now
    )
}

fun runsOf(runs: List<Row>, j: Row) = runs.filter {
    !it.deleted && it.profile == j.profile && it.str("job_id") == j.id
}.sortedByDescending { it.long("started_at") ?: 0L }

// The tasks a job's add_task wrote (source job, people the job name): open first, then done, newest first.
fun tasksOf(items: List<Row>, j: Row) = items
    .filter { !it.deleted && it.profile == j.profile && it.source == "job" && it.people == j.str("name") }
    .sortedWith(compareBy<Row> { it.status == "done" }.thenByDescending { it.madeAt })

// Each job's runs, newest first, keyed by profile and job id: one pass for the whole list.
fun runsByJob(runs: List<Row>): Map<Pair<String, String?>, List<Row>> =
    runs.filter {
        !it.deleted
    }.sortedByDescending { it.long("started_at") ?: 0L }.groupBy { it.profile to it.str("job_id") }

fun Map<Pair<String, String?>, List<Row>>.of(j: Row) = this[j.profile to j.id].orEmpty()

// `own` is the job's runs, newest first (runsOf or runsByJob).
fun isQueued(j: Row, own: List<Row>, now: Long): Boolean {
    val next = j.long("next_run_at") ?: return false
    return next <= now && own.none { it.str("status") == "running" }
}

fun isEnabled(j: Row) = j.long("enabled") == 1L

fun canRunNow(j: Row, own: List<Row>, now: Long) =
    !j.str("prompt").isNullOrBlank() && own.firstOrNull()?.str("status") != "running" && !isQueued(j, own, now)

const val FAILED_JOB_MS = 24 * 3_600_000L

class FailedJob(val job: Row, val run: Row)

// failedJobs of shared/tasks/jobRuns.ts; shared/fixtures/failed-jobs.json holds the cases. The enabled jobs whose
// newest run ended in error in the last 24 h and that are not queued.
fun failedJobs(jobs: List<Row>, runs: List<Row>, now: Long): List<FailedJob> {
    val byJob = runsByJob(runs)
    return jobs.filter { !it.deleted && isEnabled(it) }.mapNotNull { job ->
        val own = byJob.of(job)
        val run = own.firstOrNull()?.takeIf { it.str("status") == "error" } ?: return@mapNotNull null
        val done = run.long("finished_at") ?: return@mapNotNull null
        if (now - done <= FAILED_JOB_MS && !isQueued(job, own, now)) FailedJob(job, run) else null
    }
}

enum class JobState(val label: String) { Running("Running"), Queued("Queued"), Failed("Failed"), Off("Off") }

fun jobState(j: Row, own: List<Row>, now: Long): JobState? {
    val latest = own.firstOrNull()?.str("status")
    return when {
        latest == "running" -> JobState.Running
        isQueued(j, own, now) -> JobState.Queued
        latest == "error" -> JobState.Failed
        !isEnabled(j) -> JobState.Off
        else -> null
    }
}

fun nextText(t: Long, now: Long): String {
    val days = daysFrom(t, now)
    val day = when (days) { 0L -> "today"
        1L -> "tomorrow"
        -1L -> "yesterday"
        else -> weekdayDate(t) }
    return "$day ${clock(t)}"
}

// The fields a name and prompt edit changes: a blank name saves as "Untitled job", a blank prompt stays blank.
fun jobEdits(j: Row, name: String, prompt: String): Map<String, Any?> = buildMap {
    if (name != (j.str("name") ?: "")) put("name", name.trim().ifEmpty { "Untitled job" })
    if (prompt != (j.str("prompt") ?: "")) put("prompt", prompt)
}

// PROFILE_ACCOUNT of shared/protocol.ts, and pickedAccount, jobAccount and jobScan of shared/tasks/jobRuns.ts: the
// account picked on the job's page (null for Auto), the one it runs on, and the pause it waits under.
fun profileAccount(profile: String) = if (profile == "work") "alt" else "main"
fun pickedAccount(j: Row) = j.str("account")?.takeIf { it in ACCOUNT_LABEL }
fun jobAccount(j: Row) = pickedAccount(j) ?: profileAccount(j.profile)

// jobProvider of shared/tasks/jobRuns.ts: the provider a coding job's chat runs on, Claude unless another is picked.
fun jobProvider(j: Row) = j.str("provider")?.takeIf { it in listOf("claude", "openrouter", "codex") } ?: "claude"
fun jobScan(j: Row) = pickedAccount(j)?.let { "jobs:${j.profile}:$it" } ?: "jobs:${j.profile}"

// Until when the hub holds the job's runs for its account's usage limit (the `jobScan` pause), or null.
fun heldUntil(j: Row, paused: List<SyncPaused>, now: Long) = paused.firstOrNull {
    it.scan == jobScan(j) && it.until > now
}?.until

// The row's second line: the schedule, then why the job is queued or when it runs next.
fun jobMeta(j: Row, own: List<Row>, paused: List<SyncPaused>, now: Long): String {
    val next = j.long("next_run_at")
    val queued = isQueued(j, own, now)
    val held = if (queued) heldUntil(j, paused, now) else null
    val extra = when {
        held != null -> "Usage limit until ${clock(held)}"
        next != null && isEnabled(j) && !queued -> "Next ${nextText(next, now)}"
        else -> null
    }
    return listOfNotNull(describeSchedule(j.str("schedule")), extra).joinToString(" · ")
}

// An amount under half a cent shows as "<$0.01"; one under ten dollars keeps its cents.
private const val HALF_CENT = 0.005
private const val WHOLE_DOLLARS_FROM = 10

fun money(n: Double, billing: String = "usd") = unbilledText(billing) ?: when {
    n > 0 && n < HALF_CENT -> "<$0.01"
    n < WHOLE_DOLLARS_FROM -> "$" + String.format(java.util.Locale.ENGLISH, "%.2f", n)
    else -> "$" + Math.round(n)
}

fun runTime(r: Row, now: Long): String? = r.long("started_at")?.let { nextText(it, now) }

private const val MS_PER_SECOND = 1000.0
private const val SECONDS_PER_MINUTE = 60

// A run's second line: "Nothing new" for a quiet run that found nothing, then the duration and cost.
fun runMeta(r: Row): String {
    if (r.str("status") == "running") return "Running"
    val start = r.long("started_at")
    val end = r.long("finished_at")
    val secs = if (start != null && end != null) maxOf(1L, Math.round((end - start) / MS_PER_SECOND)) else 0L
    val dur = when { secs == 0L -> ""
        secs < SECONDS_PER_MINUTE -> "$secs s"
        else -> "${secs / SECONDS_PER_MINUTE} min ${secs % SECONDS_PER_MINUTE} s" }
    val cost = r.str("cost")?.toDoubleOrNull()?.takeIf { it > 0 }?.let { money(it) }
    val quiet = r.str("status") == "ok" && r.str("output")?.startsWith("NOTHING NEW", ignoreCase = true) == true
    return listOfNotNull(if (quiet) "Nothing new" else null, dur.ifEmpty { null }, cost).joinToString(" · ")
}

private const val RUN_OUTPUT_MAX = 6000

// runAsk of web/src/hub/ask/data/ask.ts; shared/fixtures/run-ask.json holds the cases. The prompt Ask Claude on a
// job run sends.
fun runAsk(name: String, startedAt: Long, output: String): String {
    val cut = if (output.length > RUN_OUTPUT_MAX) {
        "${output.take(
            RUN_OUTPUT_MAX
        )}\n(output cut at $RUN_OUTPUT_MAX characters)"
    } else {
        output
    }
    return "Help me with this job run.\n\nAbout the job run \"$name\" at ${ymd(startedAt)} ${clock(startedAt)}:\n$cut"
}

fun jobsOf(jobs: List<Row>, profile: String?) = jobs.filter {
    !it.deleted && matchesProfile(profile, it)
}.sortedBy { (it.str("name") ?: "").lowercase() }

// The folder name of a job's repo, or null for a job that only reads.
fun repoLabel(repo: String?): String? = repo?.trimEnd('/')?.substringAfterLast('/')?.ifEmpty { null }

fun toolIds(tools: String) = tools.split(',').map { it.trim() }.filter { it.isNotEmpty() }

// toggleConnector of web/src/ops/mcpHelpers.ts; shared/fixtures/toggle-connector.json holds the cases. Adds or removes
// one entry of a job's tools.
fun toggleConnector(tools: String, id: String): String {
    val list = toolIds(tools).distinct()
    return (if (id in list) list - id else list + id).joinToString(", ")
}

fun mcpToolId(server: String) = toolId(server, "*")

fun toolLabels(tools: String, servers: List<String> = emptyList()): List<String> = toolIds(tools).map { id ->
    if (id == "browser") "Chrome" else servers.firstOrNull { mcpToolId(it) == id } ?: serverName(id)
}

// The phone's probe lists only the Mac's own servers, so a claude.ai connector the desktop names from the chat
// ("claude.ai Slack") is named here from its id, mcp__claude_ai_Slack__*; any other entry keeps its text.
private val MCP_ALL = Regex("""^mcp__(.+)__\*$""")
private const val CLAUDE_AI = "claude_ai_"

fun serverName(id: String): String {
    val slug = MCP_ALL.find(id)?.groupValues?.get(1) ?: return id
    return if (slug.startsWith(CLAUDE_AI)) "claude.ai ${slug.removePrefix(CLAUDE_AI).replace('_', ' ')}" else id
}

// Which settings rows a job page shows: Provider only for coding jobs, Account unless a coding job runs off Claude,
// Quiet and Tools only for plain jobs.
data class JobFields(val provider: Boolean, val account: Boolean, val quiet: Boolean, val tools: Boolean)
fun jobFields(j: Row): JobFields {
    val coding = j.str("repo") != null
    return JobFields(
        provider = coding,
        account = !coding || jobProvider(j) == "claude",
        quiet = !coding,
        tools = !coding
    )
}

// The Account row: the picked account, else Auto (with the profile's account for plain jobs).
fun accountLine(j: Row) = pickedAccount(j)?.let {
    ACCOUNT_LABEL[it]
} ?: if (j.str("repo") != null) "Auto" else "Auto, ${ACCOUNT_LABEL[jobAccount(j)]}"

// The Allowed tools row: their labels, or None.
fun toolsLine(j: Row, servers: List<String>) = j.str("tools")?.takeIf {
    it.isNotBlank()
}?.let { toolLabels(it, servers).joinToString(", ") } ?: "None"

// The notes under the settings of a coding job: where it runs, and for Codex what it can read.
fun jobFootnotes(j: Row): List<String> {
    if (j.str("repo") == null) return emptyList()
    val provider = jobProvider(j)
    val where = repoLabel(
        j.str("repo")
    )?.let { repo ->
        "Runs in a new worktree of $repo on the hub's Mac${if (provider == "claude") {
            ""
        } else {
            " on ${providerLabel(
                provider
            )}"
        }}. Nothing is pushed until you approve it."
    }
    val codex = "Codex can write only in the worktree and reach only the allowed domains, but it can read every " +
        "folder, including the secret ones Claude blocks."
    return listOfNotNull(where, codex.takeIf { provider == "codex" })
}
