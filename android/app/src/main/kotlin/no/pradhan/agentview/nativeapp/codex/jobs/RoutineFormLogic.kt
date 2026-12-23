package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.serialization.json.JsonNull
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.edited
import java.io.Serializable
import java.util.UUID

const val CUSTOM = "custom"

private const val CUSTOM_LABEL = "Custom"

private val KINDS = listOf(
    "hourly" to "Every hour",
    "daily" to "Every day",
    "weekdays" to "Weekdays",
    "weekly" to "Once a week"
)

// What the form holds; Serializable so a rotation keeps it. `custom` is a saved schedule the form cannot make.
data class RoutineForm(
    val name: String = "",
    val prompt: String = "",
    val kind: String = "daily",
    val day: String = "mon",
    val time: String = "09:00",
    val custom: String? = null,
    val account: String? = null,
    val tools: String? = null,
    val quiet: Boolean = false
) : Serializable {
    val schedule get() = if (kind == CUSTOM) custom.orEmpty() else scheduleOf(kind, day, time)
    val ready get() = name.isNotBlank() && prompt.isNotBlank()

    private companion object {
        const val serialVersionUID = 1L
    }
}

private fun RoutineForm.scheduled(schedule: String?): RoutineForm {
    val s = parseSchedule(schedule)
    return copy(kind = s.kind, day = s.day, time = s.time, custom = schedule.takeIf { s.kind == CUSTOM })
}

fun presetForm(p: JobPreset) = RoutineForm(p.name, p.prompt, quiet = p.quiet).scheduled(p.schedule)

// What Mordin proposes in the thread. Its tools stay yours to pick.
fun proposedForm(name: String, prompt: String, schedule: String, quiet: Boolean) =
    RoutineForm(name, prompt, quiet = quiet).scheduled(schedule)

fun routineForm(j: Row) = RoutineForm(
    name = j.str("name").orEmpty(),
    prompt = j.str("prompt").orEmpty(),
    account = j.str("account"),
    tools = j.str("tools"),
    quiet = j.long("quiet") == 1L
).scheduled(j.str("schedule"))

private const val NAME_MAX = 40
private val SENTENCE_END = Regex("[.!?](?=\\s|$)|\\n")

// A routine's name from its instructions: the first sentence, cut at a word.
fun nameFrom(prompt: String): String {
    val first = prompt.trim().split(SENTENCE_END, limit = 2).first().trim()
    if (first.length <= NAME_MAX) return first
    val cut = first.take(NAME_MAX + 1)
    return cut.substringBeforeLast(' ', cut.take(NAME_MAX)).trimEnd(' ', ',', ':', ';')
}

// New instructions. The name follows them until you give it another.
fun RoutineForm.told(text: String): RoutineForm =
    copy(prompt = text, name = if (name.isBlank() || name == nameFrom(prompt)) nameFrom(text) else name)

// Custom is a choice only for a routine that has such a schedule, so it can be put back before saving.
fun repeatChoices(form: RoutineForm) = KINDS + listOfNotNull((CUSTOM to CUSTOM_LABEL).takeIf { form.custom != null })

// shared/fixtures/job-edit.json holds the cases. Only what the form changed since it opened, so fields it does not show
// and changes made elsewhere meanwhile stay.
fun formEdits(from: RoutineForm, to: RoutineForm): Map<String, Any?> {
    val old = savedFields(from)
    val changed = savedFields(to).filter { (k, v) -> v != old[k] }
    return if ("schedule" in changed) changed + ("next_run_at" to null) else changed
}

private fun savedFields(form: RoutineForm): Map<String, Any?> = mapOf(
    "name" to form.name.trim().ifEmpty { "Untitled job" },
    "prompt" to form.prompt,
    "schedule" to form.schedule,
    "account" to form.account,
    "tools" to form.tools,
    "quiet" to if (form.quiet) 1 else 0
)

fun newRoutineFields(form: RoutineForm): Map<String, Any?> =
    savedFields(form).filterValues { it != null && it != 0 } + ("enabled" to 1)

fun newRoutine(profile: String, form: RoutineForm, now: Long, id: String = UUID.randomUUID().toString()): Row {
    val blank = Row("jobs", id, profile, updatedAt = now, f = SYNCED_FIELDS.getValue("jobs").associateWith { JsonNull })
    return edited(blank, newRoutineFields(form), now)
}
