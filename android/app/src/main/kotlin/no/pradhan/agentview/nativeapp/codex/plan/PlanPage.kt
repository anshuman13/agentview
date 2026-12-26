package no.pradhan.agentview.nativeapp.codex.plan

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.overview.NoTasks
import no.pradhan.agentview.nativeapp.codex.overview.homeDayOf
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.tasks.withEstimate
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PageHeading
import no.pradhan.agentview.nativeapp.ui.QuietHeading
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SnackFloor
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.timeWidth
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

// Plan your day, behind All of today: the tasks between the meetings, the question how long one takes, and the page of
// one that is too long. The rules and words are in PlanDay.kt.

const val PLAN_ROUTE = "today:plan"
const val NEXT_ROUTE = "today:plan:tomorrow"
private const val LONG = "today:plan:long:"
private const val LONG_NEXT = "today:plan:tomorrow:long:"

internal class PlanLinks(
    val open: (HubRow) -> Unit,
    val push: (String) -> Unit,
    val pop: () -> Unit,
    val floor: SnackFloor
)

// What the page shows: the plan, the rows of its tasks and what it goes around.
private class PlanView(
    val on: On,
    val plan: Plan,
    val tasks: Map<String, HubRow>,
    val around: List<Around>,
    // When the meetings of today start.
    val meetings: List<Long>,
    val fit: (HubRow, Int) -> Pair<Long, Span>?,
    // The plan after something more was said.
    val again: (Said) -> Plan
)

// What it does: the plan so far, the tasks and the way.
private class PlanDoes(val desk: DayPlan, val actions: TaskActions, val links: PlanLinks, val now: Long)

@Composable
private fun rememberPlan(st: CodexState, profile: String?, now: Long, on: On, desk: DayPlan): PlanView {
    val said = desk.said(on)
    return remember(st.items, st.meetings, profile, on, said, now / MINUTE_MS) {
        val day = homeDayOf(st.items, st.meetings, profile, now)
        val tasks = st.items.associateBy { it.key }
        val jobs = jobsOf(day, tasks, on, now, desk::hasHour)
        val ours = jobs.mapTo(HashSet()) { it.key }
        val around = { at: Long -> aroundOf(st.items, st.meetings, profile, at, ours) }
        val busy = around(on.day(now))
        val again = { s: Said -> planOf(jobs, s, busy.map { it.span }, on.day(now), now) }
        val ahead = busy.filter { maxOf(it.span.first, it.span.second) > now }
        val fit = { r: HubRow, min: Int ->
            fitOf(min, r.profile == WORK, on.day(now)) { d -> around(d).map { it.span } }
        }
        val meetings = (day.before + day.after).filter { it.meeting }.map { it.at }
        PlanView(on, again(said), tasks.filterKeys { it in ours }, ahead, meetings, fit, again)
    }
}

@Composable
internal fun PlanPage(
    route: String,
    st: CodexState,
    profile: String?,
    now: Long,
    desk: DayPlan,
    actions: TaskActions,
    links: PlanLinks
) {
    val on = if (route.startsWith(NEXT_ROUTE)) On.Tomorrow else On.Today
    val view = rememberPlan(st, profile, now, on, desk)
    val does = PlanDoes(desk, actions, links, now)
    val key = route.substringAfter("long:", "")
    if (key.isEmpty()) PlanList(view, does) else LongOne(key, view, does)
}

@Composable
private fun PlanList(view: PlanView, does: PlanDoes) {
    val (on, links) = view.on to does.links
    Column(Modifier.fillMaxSize()) {
        PageHeader("", links.pop)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp16)) {
            PageHeading(on.title)
            when {
                // The last one is done.
                view.tasks.isEmpty() -> NoTasks(view.meetings, does.now)
                view.plan.full == null -> PlanRows(view, does)
                else -> FullDay(view.plan.full, view, does)
            }
        }
        val slots = view.plan.slots
        val gone = if (on == On.Today) does.desk.said(on).out.count { it in view.tasks } else 0
        if (slots.isEmpty() && gone == 0) return@Column
        ButtonRow(Modifier.aboveSnacks(links.floor).padding(vertical = Tokens.sp6)) {
            Button(on.put(slots.size, gone), {
                does.desk.put(slots, view.tasks, on, does.actions)
                links.pop()
            }, Modifier.weight(1f), ButtonVariant.Filled)
        }
    }
}

@Composable
private fun Line(text: String, color: Color = av.fg) = Text(
    text,
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    style = Type.body,
    color = color
)

@Composable
private fun ColumnScope.PlanRows(view: PlanView, does: PlanDoes) {
    val plan = view.plan
    Line(view.on.intro, av.fgMuted)
    plan.asks?.let(view.tasks::get)?.let { HowLong(it, view.on, does) }
    val rows = view.around.map { it.span.first to (it as Any) } + plan.slots.map { it.at to (it as Any) }
    rows.sortedBy { it.first }.forEach { (_, it) ->
        when (it) {
            is Around -> AroundRow(it, does.links.open)
            is Slot -> view.tasks[it.key]?.let { r -> SlotRow(it, r, view.on, does) }
        }
    }
    if (plan.long.isEmpty()) return
    QuietHeading("Too long for ${view.on.word}")
    plan.long.forEach { (k, min) ->
        val r = view.tasks[k] ?: return@forEach
        val to = if (view.on == On.Today) LONG else LONG_NEXT
        val open = { does.links.push(to + k) }
        val done = { does.actions.done(r) }
        val why = longRow(min, plan.free)
        ItemRow(taskTitle(r), open, RowLead.Ring(RingState.Task), line = why, wraps = true, onRing = done, lined = true)
    }
}

// The question how long one task takes. The next one comes up under the finger that answered the last.
@Composable
private fun HowLong(r: HubRow, on: On, does: PlanDoes) {
    val around = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
    AskCard("How long does “${taskTitle(r)}” take?", around) {
        Text("Then it can get a place in the day.", style = Type.body, color = av.fgMuted)
        Rests(r.key) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                ASKED.forEach { min ->
                    Button(shortLength(min), {
                        does.actions.edit(r, mapOf("title" to titleWith(r, min)))
                    }, variant = ButtonVariant.Raised)
                }
                Button("Not ${on.word}", { leaveOut(r, on, does) }, variant = ButtonVariant.Plain)
            }
        }
    }
}

private fun titleWith(r: HubRow, min: Int) = withEstimate(r.str("title").orEmpty().ifBlank { taskTitle(r) }, min)

private fun leaveOut(r: HubRow, on: On, does: PlanDoes) {
    val back = does.desk.leaveOut(r, on)
    does.actions.undoable("${taskTitle(r)} is left out", back)
}

@Composable
private fun TimeText(at: Long) = Text(
    clock(at),
    Modifier.padding(end = Tokens.sp6).width(timeWidth(Type.body)),
    style = Type.body,
    color = av.fgMuted
)

@Composable
private fun AroundRow(a: Around, open: (HubRow) -> Unit) = Row(
    Modifier.fillMaxWidth().clickable { open(a.row) }.heightIn(min = Tokens.touch)
        .padding(horizontal = Tokens.listPad + Tokens.sp6, vertical = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    TimeText(a.span.first)
    Text(a.title, Modifier.weight(1f), style = Type.body, color = av.fgMuted)
}

@Composable
private fun SlotRow(s: Slot, r: HubRow, on: On, does: PlanDoes) {
    val shape = RoundedCornerShape(Tokens.radius)
    Row(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2).fillMaxWidth().clip(shape)
            .background(av.groupCard).border(BorderStroke(Tokens.hairline, av.border), shape)
            .clickable { does.links.open(r) }.padding(start = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically
    ) {
        TimeText(s.at)
        Column(Modifier.weight(1f).padding(vertical = Tokens.sp4)) {
            Text(taskTitle(r), style = Type.body, color = av.fg)
            s.min?.let { Text(shortLength(it), style = Type.meta, color = av.fgMuted) }
        }
        IconBtn("close", "Not ${on.word}", { leaveOut(r, on, does) })
    }
}

@Composable
private fun FullDay(why: String, view: PlanView, does: PlanDoes) {
    Line(why)
    if (view.on == On.Today) {
        // It takes the place of this page, so Back goes to All of today.
        ButtonRow(Modifier.padding(vertical = Tokens.sp4)) {
            Button("Plan tomorrow instead", {
                does.desk.open(On.Tomorrow)
                does.links.pop()
                does.links.push(NEXT_ROUTE)
            }, variant = ButtonVariant.Raised)
        }
    }
    view.around.sortedBy { it.span.first }.forEach { AroundRow(it, does.links.open) }
}

// It closes by itself once the task has room, moved to another day or is done.
@Composable
private fun LongOne(key: String, view: PlanView, does: PlanDoes) {
    val long = view.plan.long.firstOrNull { it.first == key }
    LaunchedEffect(long == null) { if (long == null) does.links.pop() }
    val row = view.tasks[key]
    if (long != null && row != null) LongPage(row, long.second, view, does)
}

// What can be done with one that is too long.
@Composable
private fun LongPage(r: HubRow, min: Int, view: PlanView, does: PlanDoes) = Column(Modifier.fillMaxSize()) {
    val (on, now) = view.on to does.now
    val fit = remember(view, r) { view.fit(r, min) }
    val words = fit?.let { (at, gap) -> fitWords(at, gap, now) }
    PageHeader("", does.links.pop)
    PageHeading(taskTitle(r))
    Line(on.longWords(min, view.plan.free))
    FlowRow(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (fit != null && words != null) {
            Button(words.second, { does.actions.reschedule(listOf(r), fit.first) }, variant = ButtonVariant.Raised)
        }
        if (view.plan.free >= HOUR_MIN && min > HOUR_MIN) {
            Button("Do 1 hour of it ${on.word}", { takeHour(r, view, does) }, variant = ButtonVariant.Raised)
        }
    }
    Line(words?.let { "Free ${it.first}" } ?: "No day in the next two weeks has that much free time.", av.fgMuted)
}

private fun takeHour(r: HubRow, view: PlanView, does: PlanDoes) {
    val back = does.desk.takeHour(r.key, view.on)
    val at = view.again(does.desk.said(view.on)).slots.firstOrNull { it.key == r.key }?.at
    does.actions.undoable("1 hour is in the plan at ${clock(at ?: does.now)}", back)
}
