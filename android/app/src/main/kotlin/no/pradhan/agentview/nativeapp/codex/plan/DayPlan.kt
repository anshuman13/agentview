package no.pradhan.agentview.nativeapp.codex.plan

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.dayEnd
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.overview.HomeDay
import no.pradhan.agentview.nativeapp.codex.overview.allDay
import no.pradhan.agentview.nativeapp.codex.overview.dayMeetings
import no.pradhan.agentview.nativeapp.codex.overview.dueAt
import no.pradhan.agentview.nativeapp.codex.overview.hasTime
import no.pradhan.agentview.nativeapp.codex.tasks.estimateOf
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.time.Instant

private const val PLANNED = "tasks.planned"
private const val PLANNED_WAS = "tasks.plannedwas"
private const val HOURS = "tasks.plannedhours"
private const val HOURS_WAS = "tasks.plannedhourswas"

// What was said on Plan your day, which is over with the day, what could not be saved, and the times it gave.
class DayPlan(private val kv: KeyValue, private val now: () -> Long = System::currentTimeMillis) {
    private val times = MapSerializer(String.serializer(), Long.serializer())
    private var day by mutableLongStateOf(0L)
    private var said by mutableStateOf(emptyMap<On, Said>())
    private var missed by mutableStateOf(emptyList<Pair<Row, Long>>())
    private var planned by mutableStateOf(kv.decodeOrKeep(PLANNED, times, emptyMap()))

    // The times the plan before gave, which Undo or a time that could not be saved leaves a task at.
    private var plannedWas by mutableStateOf(kv.decodeOrKeep(PLANNED_WAS, times, emptyMap()))

    // The times of those that got an hour in place of their whole length.
    private var hours by mutableStateOf(kv.decodeOrKeep(HOURS, times, emptyMap()))
    private var hoursWas by mutableStateOf(kv.decodeOrKeep(HOURS_WAS, times, emptyMap()))

    private val fresh get() = day == dayStart(now())

    // The tasks whose new time could not be saved, with that time.
    val failed get() = if (fresh) missed else emptyList()

    fun said(on: On) = said[on]?.takeIf { fresh } ?: Said()

    private fun say(on: On, to: Said) {
        val before = if (fresh) said else emptyMap()
        if (!fresh) missed = emptyList()
        day = dayStart(now())
        said = before + (on to to)
    }

    // From All of today: whoever was taken out before is asked about again.
    fun open(on: On) = say(on, said(on).copy(out = emptySet()))

    private fun hasPlanned(r: Row) = r.at != null && (planned[r.key] == r.at || plannedWas[r.key] == r.at)

    // One that got an hour of it still has that while it has the time.
    fun hasHour(r: Row) = r.at != null && (hours[r.key] == r.at || hoursWas[r.key] == r.at)

    // The button is Change the plan while a task still has the time it got.
    fun isPlanned(tasks: List<Row>) = tasks.any(::hasPlanned)

    // Gives what takes it back. An hour of a long one goes, and it is too long again, unless it is saved.
    fun leaveOut(r: Row, on: On): () -> Unit {
        val k = r.key
        val was = said(on)
        if (k in was.hours && !(on == On.Today && hasPlanned(r))) {
            say(on, was.copy(hours = was.hours - k))
            return { say(on, said(on).let { it.copy(hours = it.hours + k) }) }
        }
        say(on, was.copy(out = was.out + k))
        return { say(on, said(on).let { it.copy(out = it.out - k) }) }
    }

    fun takeHour(k: String, on: On): () -> Unit {
        say(on, said(on).let { it.copy(hours = it.hours + k) })
        return { say(on, said(on).let { it.copy(hours = it.hours - k) }) }
    }

    // Saves the times that were on the page. Who is not for today goes to tomorrow, without a time.
    fun put(slots: List<Slot>, tasks: Map<String, Row>, on: On, actions: TaskActions) {
        val out = if (on == On.Today) said(on).out else emptySet()
        val tomorrow = atHour(Instant.ofEpochMilli(dayEnd(now())).atZone(codexZone).toLocalDate(), MORNING)
        val times = slots.map { it.key to it.at } + out.map { it to tomorrow }
        val changes = times.mapNotNull { (k, at) -> tasks[k]?.takeIf { it.at != at }?.let { it to at } }
        val got = slots.filter { it.key in said(on).hours }.associate { it.key to it.at }
        hoursWas = timesOf(tasks.values.filter(::hasHour))
        hours = hours.filterValues { it >= dayStart(now()) } + got
        keep(HOURS, hours)
        keep(HOURS_WAS, hoursWas)
        if (on == On.Today) {
            // One that had its time before the plan does not count, as it has it after Undo too.
            val new = changes.mapTo(HashSet()) { it.first.key }
            val was = timesOf(tasks.values.filter(::hasPlanned))
            planned = slots.filter { new.isEmpty() || it.key in new || was[it.key] == it.at }
                .associate { it.key to it.at }
            plannedWas = was
            keep(PLANNED, planned)
            keep(PLANNED_WAS, plannedWas)
        }
        open(on)
        save(changes, slots.size, on, actions)
    }

    private fun timesOf(rows: List<Row>) = rows.associate { it.key to (it.at ?: 0L) }

    private fun keep(name: String, to: Map<String, Long>) = kv.put(name, protocolJson.encodeToString(times, to))

    fun retry(actions: TaskActions) = failed.let { save(it, it.count(::isToday), On.Today, actions) }

    private fun isToday(time: Pair<Row, Long>) = time.second < dayEnd(now())

    // n tasks have their time once all of changes are saved.
    private fun save(changes: List<Pair<Row, Long>>, n: Int, on: On, actions: TaskActions) {
        val ours = { time: Pair<Row, Long> -> on == On.Tomorrow || isToday(time) }
        missed = actions.giveTimes(changes) { done, failed ->
            on.done(n - failed.count(ours), done.count { !ours(it) })
        }
    }
}

// Something of the day that the plan goes around: a meeting, or a task that has its time on another day than today.
class Around(val row: Row, val span: Span) {
    val title get() = if (row.table == "meetings") meetingTitle(row) else taskTitle(row)
}

private fun minutesOf(r: Row) = estimateOf(r.str("title").orEmpty())

fun aroundOf(items: List<Row>, meetings: List<Row>, profile: String?, day: Long, today: Set<String>): List<Around> {
    val met = dayMeetings(meetings, profile).filterNot(::allDay).map { m ->
        val starts = m.startsAt ?: 0L
        Around(m, starts to (m.endsAt ?: starts))
    }
    val set = items.filter {
        !it.deleted && it.status == "open" && it.source != "calendar" && it.key !in today && matchesProfile(profile, it)
    }.mapNotNull { r ->
        val at = r.at?.let(::dueAt)?.takeIf(::hasTime) ?: return@mapNotNull null
        Around(r, at to at + (minutesOf(r) ?: DEFAULT_MIN) * MINUTE_MS)
    }
    val (start, end) = dayStart(day) to dayEnd(day)
    return (met + set).filter { it.span.first < end && maxOf(it.span.second, it.span.first + 1) > start }
}

// The tasks of today in the order All of today has them.
fun jobsOf(day: HomeDay, tasks: Map<String, Row>, on: On, now: Long, hasHour: (Row) -> Boolean): List<Job> =
    (day.late + day.before + day.after + day.any).filter { !it.meeting }.mapNotNull { e ->
        val row = tasks[e.key] ?: return@mapNotNull null
        val set = e.at.takeIf { on == On.Today && hasTime(it) && it >= dayStart(now) }
        Job(e.key, set, if (set != null && hasHour(row)) HOUR_MIN else minutesOf(row))
    }
