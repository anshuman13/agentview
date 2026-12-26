package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.ui.plural

// What a task's title and text say, taken apart for the page and the row: the estimate at the end of the title, and
// the repeat rule, the note and the steps in the text.

private const val HOUR_MIN = 60

// shared/tasks/plan.ts estimateMin and minutesText: "~30m", "~2h", "~1h30".
private val ESTIMATE = Regex(
    "~\\s*(?:(\\d+)\\s*h(?:\\s*(\\d+)\\s*m?)?|(\\d+)\\s*m(?:ins?)?)\\b",
    RegexOption.IGNORE_CASE
)
private val SPACES = Regex("\\s{2,}")

fun estimateOf(title: String): Int? {
    val (hours, rest, minutes) = ESTIMATE.find(title)?.destructured ?: return null
    val whole = hours.toIntOrNull()?.times(HOUR_MIN)
    val n = if (whole == null) minutes.toIntOrNull() else whole + (rest.toIntOrNull() ?: 0)
    return n?.takeIf { it > 0 }
}

fun minutesText(n: Int) = when {
    n < HOUR_MIN -> "${n}m"
    n % HOUR_MIN == 0 -> "${n / HOUR_MIN}h"
    else -> "${n / HOUR_MIN}h${(n % HOUR_MIN).toString().padStart(2, '0')}"
}

// The lengths to choose from.
val LENGTHS = listOf("~15m", "~30m", "~1h", "~2h", "~4h").mapNotNull(::estimateOf)
private const val HALF_DAY = 240

// "1 hour" or "Half a day", as the page says how long a task takes.
fun lengthWords(minutes: Int): String {
    if (minutes == HALF_DAY) return "Half a day"
    val hours = plural(minutes / HOUR_MIN, "hour").takeIf { minutes >= HOUR_MIN }
    val rest = plural(minutes % HOUR_MIN, "minute").takeIf { minutes % HOUR_MIN > 0 }
    return listOfNotNull(hours, rest).joinToString(" ")
}

private fun bare(title: String) = title.replace(ESTIMATE, " ").replace(SPACES, " ").trim()

// The title as it is read; a title that is only an estimate stays as it is.
fun withoutEstimate(title: String): String =
    if (ESTIMATE.containsMatchIn(title)) bare(title).ifEmpty { title.trim() } else title

fun withEstimate(title: String, minutes: Int?): String =
    listOfNotNull(bare(title).ifEmpty { null }, minutes?.let { "~${minutesText(it)}" }).joinToString(" ")

// The title while it is typed. Its estimate is not in the field, and goes back at the end of what is saved.
data class TitleEdit(val text: String, val minutes: Int?) {
    val title: String
        get() = when {
            text.isBlank() -> ""
            minutes == null || estimateOf(text) != null -> text
            else -> "${text.trimEnd()} ~${minutesText(minutes)}"
        }

    // The same edit while saved is what it made, else the text another device or an action put there.
    fun follow(saved: String) = if (title == saved) this else titleEdit(saved)
}

fun titleEdit(title: String) = TitleEdit(withoutEstimate(title), estimateOf(title))

private const val RULE = "Repeats:"
private val EVERY = Regex("\\bevery\\s+(\\w+)", RegexOption.IGNORE_CASE)

// "Every month" for the rule on the first line of the text.
fun repeatWords(text: String): String {
    val word = EVERY.find(text.substringBefore('\n'))?.groupValues?.get(1)?.lowercase() ?: return "Repeats"
    return "Every " + if (word in WEEKDAYS) word.replaceFirstChar { it.uppercase() } else word
}

// A note from before the assistant was called Mordin.
private val OLD_CLOSED = Regex("^Closed by Codex", RegexOption.MULTILINE)

// The text without the rule on its first line, as it is edited, and the edited text with the rule back.
fun textToEdit(text: String) = (if (text.startsWith(RULE)) text.substringAfter('\n', "") else text)
    .replace(OLD_CLOSED, "Closed by Mordin")

fun editedText(text: String, typed: String): String {
    if (!text.startsWith(RULE)) return typed
    val rule = text.substringBefore('\n')
    return if (typed.isEmpty()) rule else "$rule\n$typed"
}

private val DONE_CHECK = listOf("Closed by the done check: ", "Maybe done: ")
private val BLANK_LINES = Regex("\\n{3,}")

// The note: the text without the lines the page shows elsewhere, which are the rule, the steps and the done check's.
fun noteOf(text: String): String = textToEdit(text).lines()
    .filter { line -> checkItems(line).isEmpty() && DONE_CHECK.none { line.startsWith(it) } }
    .joinToString("\n").replace(BLANK_LINES, "\n\n").trim()

private val MARKS = Regex("([\\\\`*_~])")

// The note as Markdown: every line break stays, and a web address is a link with a short name.
fun noteMarkdown(note: String): String {
    // The longest first, so an address that starts with another one is still whole.
    val urls = linksIn(note, Int.MAX_VALUE).sortedByDescending { it.length }.joinToString("|") { Regex.escape(it) }
    val linked = if (urls.isEmpty()) {
        note
    } else {
        // An address that already is a Markdown link stays as it is.
        Regex("(?<!\\]\\()(?<!<)(?:$urls)").replace(note) { m ->
            val name = (linkDomain(m.value) + linkPath(m.value)).replace(MARKS, "\\\\$1")
            "[$name](<${m.value}>)"
        }
    }
    return linked.replace("\n", "  \n")
}
