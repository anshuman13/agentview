package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.ChoiceSetting
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.FormSheet
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.TimeDialog
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens

internal const val QUIET_TITLE = "Only push when it found something"
private const val PROMPT_LINES = 4

private enum class FormPicker { Account, Tools, Day, Time }

// The words and rows that differ between a new routine and a saved one.
private class FormLook(
    val title: String,
    val action: String,
    val profile: String,
    val coding: Boolean,
    val rows: JobFields
)

@Composable
internal fun NewRoutineSheet(
    hub: Hub,
    actions: TaskActions,
    profile: String,
    start: RoutineForm,
    onDismiss: () -> Unit
) {
    val rows = JobFields(provider = false, account = true, quiet = true, tools = true)
    RoutineSheet(hub, FormLook("New routine", "Create routine", profile, false, rows), start, { _, form ->
        actions.create(newRoutine(profile, form, System.currentTimeMillis()), "Routine created")
    }, onDismiss)
}

@Composable
internal fun EditRoutineSheet(hub: Hub, actions: TaskActions, job: Row, onDismiss: () -> Unit) {
    val look = FormLook("Edit routine", "Save", job.profile, job.str("repo") != null, jobFields(job))
    RoutineSheet(hub, look, routineForm(job), { from, to ->
        val patch = formEdits(from, to)
        if (patch.isNotEmpty()) actions.change(job, patch, "Routine saved")
    }, onDismiss)
}

@Composable
private fun RoutineSheet(
    hub: Hub,
    look: FormLook,
    start: RoutineForm,
    onSave: (from: RoutineForm, to: RoutineForm) -> Unit,
    onDismiss: () -> Unit
) {
    val from = rememberSaveable { start }
    var form by rememberSaveable { mutableStateOf(from) }
    var picker by remember { mutableStateOf<FormPicker?>(null) }
    val probe = rememberMcpProbe(hub)
    val change = { to: RoutineForm -> form = to }
    val pick = { to: FormPicker -> picker = to }
    FormSheet(look.title, look.action, form.ready, formEdits(from, form).isNotEmpty(), {
        onSave(from, form)
        onDismiss()
    }, onDismiss) {
        FormText(form, change)
        AccessGroup(form, look, probe, pick)
        ScheduleGroup(form, change, pick)
        if (look.rows.quiet) {
            Group {
                ListRow(
                    QUIET_TITLE,
                    "A reply starting with NOTHING NEW is kept in the runs but not pushed",
                    toggle = Toggle(form.quiet) { change(form.copy(quiet = it)) }
                )
            }
        }
    }
    picker?.let { FormPickerSheet(hub, it, form, look.profile, probe, change) { picker = null } }
}

@Composable
private fun FormPickerSheet(
    hub: Hub,
    picker: FormPicker,
    form: RoutineForm,
    profile: String,
    probe: McpProbe,
    onChange: (RoutineForm) -> Unit,
    onDismiss: () -> Unit
) = when (picker) {
    FormPicker.Account -> JobAccountSheet(profile, form.account, { onChange(form.copy(account = it)) }, onDismiss)
    FormPicker.Tools ->
        JobToolsSheet(hub, form.tools.orEmpty(), probe, { onChange(form.copy(tools = it)) }, onDismiss)
    FormPicker.Day -> DaySheet(form.day, { onChange(form.copy(day = it)) }, onDismiss)
    FormPicker.Time -> RoutineTime(form.time, { onChange(form.copy(time = it)) }, onDismiss)
}

@Composable
private fun AccessGroup(form: RoutineForm, look: FormLook, probe: McpProbe, onPick: (FormPicker) -> Unit) {
    if (!look.rows.account && !look.rows.tools) return
    Group {
        if (look.rows.account) {
            ValueRow("Account", accountLine(form.account, look.profile, look.coding)) { onPick(FormPicker.Account) }
        }
        if (look.rows.account && look.rows.tools) Hairline()
        if (look.rows.tools) {
            ValueRow("Allowed tools", toolsValue(form.tools, probe.names)) { onPick(FormPicker.Tools) }
        }
    }
}

@Composable
private fun FormText(form: RoutineForm, onChange: (RoutineForm) -> Unit) {
    Column(
        Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        TextField(form.name, { onChange(form.copy(name = it)) }, label = "Name", singleLine = true)
        TextField(
            form.prompt,
            { onChange(form.copy(prompt = it)) },
            label = "Instructions",
            placeholder = "What should it do each time?",
            minLines = PROMPT_LINES
        )
    }
}

@Composable
private fun ScheduleGroup(form: RoutineForm, onChange: (RoutineForm) -> Unit, onPick: (FormPicker) -> Unit) {
    Group {
        val words = if (form.kind == CUSTOM) describeSchedule(form.custom) else null
        ChoiceSetting("Repeats", repeatChoices(form), form.kind, words) { onChange(form.copy(kind = it)) }
        if (form.kind == "weekly") {
            Hairline()
            ValueRow("Day", dayName(DAYS.indexOf(form.day))) { onPick(FormPicker.Day) }
        }
        if (form.kind != "hourly" && form.kind != CUSTOM) {
            Hairline()
            ValueRow("Time", form.time) { onPick(FormPicker.Time) }
        }
    }
}

@Composable
private fun ValueRow(title: String, value: String, onClick: () -> Unit) =
    ListRow(title, onClick = onClick, trailing = { Chevron(value) })

private fun dayName(i: Int) = DAY_NAMES[i].removeSuffix("s")

@Composable
private fun DaySheet(day: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    Sheet(onDismiss, "Day", padded = false) {
        Group {
            // Monday first, Sunday (0) last.
            List(DAYS_PER_WEEK) { (it + 1) % DAYS_PER_WEEK }.forEachIndexed { row, i ->
                if (row > 0) Hairline()
                ChoiceRow(dayName(i), checked = DAYS[i] == day, onClick = {
                    onPick(DAYS[i])
                    onDismiss()
                })
            }
        }
    }
}

@Composable
private fun RoutineTime(time: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val (hour, minute) = time.split(":").map { it.toInt() }
    TimeDialog("Time", hour, minute, "Set", "Cancel", { h, m ->
        onPick("%02d:%02d".format(h, m))
        onDismiss()
    }, onDismiss, onDismiss)
}
