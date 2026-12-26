package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.guessProfile
import no.pradhan.agentview.nativeapp.codex.nineToday
import no.pradhan.agentview.nativeapp.codex.parseWhen
import no.pradhan.agentview.nativeapp.codex.stripWhen
import kotlin.math.roundToInt

// What a new task's line says: its title, due time, #tags, length and repeat, and how the app says it back. The desktop
// has the same in capture.rs; both run shared/fixtures/quick-add.json.

private const val WITHOUT_DATE = "without a date"
private const val HOUR_MIN = 60
private const val MINUTES_GROUP = 3

// words were read as the time. repeat is the "Repeats: ..." line.
data class NewTask(
    val title: String,
    val at: Long? = null,
    val repeat: String? = null,
    val words: String? = null,
    val tags: List<String> = emptyList()
) {
    // The text it is saved with, and its other fields.
    val text get() = listOfNotNull(title, repeat).joinToString("\n")
    val extra: Map<String, Any?> get() = if (tags.isEmpty()) emptyMap() else mapOf("tags" to tags.joinToString(" "))

    // The day and time that were read, as the box shows them.
    fun whenRead(now: Long) =
        whenIn(at, repeat, now, " ")?.replaceFirstChar { it.uppercase() } ?: "No date"

    // What else was read: the tags and the length.
    val more get() = tags.map { "#$it" } + listOfNotNull(estimateOf(title)?.let(::minutesText))

    // What the line after it says.
    fun added(now: Long) = "Added " + (whenIn(at, repeat, now, " ")?.let { "for $it" } ?: WITHOUT_DATE)
}

// "tomorrow 10:00" or "every Monday 09:00", with sep before the time.
private fun whenIn(at: Long?, repeat: String?, now: Long, sep: String): String? {
    if (repeat == null) return at?.let { dayTimeWords(it, now, sep) }
    val words = ruleWords(repeat)
    return words.substringBeforeLast(' ') + sep + words.substringAfterLast(' ')
}

// What Mordin says about a task that was added in his box, also after it was changed.
fun listed(task: Row, now: Long): String {
    val title = "\u201c${taskTitle(task)}\u201d"
    val rule = task.text?.takeIf(::isRepeat)?.substringBefore('\n')
    return when (task.status) {
        "done" -> "$title is done."
        "dismissed" -> "$title is off your list."
        else -> "$title is on your list ${whenIn(task.at, rule, now, " at ")?.let { "for $it" } ?: WITHOUT_DATE}."
    }
}

// Work or personal by the words of a new task.
fun sideOf(typed: String, meetings: List<Row>, now: Long = System.currentTimeMillis()) =
    guessProfile(typed, meetings, WORK, now)

private val TAG = Regex("(?:^|\\s)#([\\p{L}\\d_-]+)")
private val SPACES = Regex("\\s+")

private fun oneLine(text: String) = text.trim().replace(SPACES, " ")

// off holds the words that were read as a time and are none. They stay so while some of them are taken away.
fun parseNewTask(typed: String, off: String?, now: Long): NewTask {
    val tags = TAG.findAll(typed).map { it.groupValues[1].lowercase() }.toList()
    val plain = oneLine(typed.replace(TAG, ""))
    val meant = { words: String -> off == null || words !in off }
    val rule = parseRepeat(plain, now)?.takeIf { meant(it.words) }
    val new = if (rule != null) {
        NewTask(rule.title, rule.at, rule.text, rule.words)
    } else {
        val read = parseWhen(plain, now)
        val words = read?.spans?.joinToString(" ") { plain.substring(it).trim() }?.takeIf(meant)
        val time = read.takeIf { words != null }
        // Today without a time is only the day.
        NewTask(stripWhen(plain, time), time?.let { it.at ?: nineToday(now) }, words = words)
    }
    val title = new.title.ifEmpty { plain.ifEmpty { typed.trim() } }
    return new.copy(title = lengthLast(title), tags = tags)
}

// A length in a title without the "~": "30m", "1h 30m", "1.5 hours". The longest unit comes first.
private val LENGTH = Regex(
    "~?\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*(?:hours?|hrs?|h)(?:\\s*(\\d+)\\s*(?:minutes?|mins?|m))?|" +
        "(\\d+(?:[.,]\\d+)?)\\s*(?:minutes?|mins?|m))",
    RegexOption.IGNORE_CASE
)
private val NOT_BEFORE = Regex("\\b(?:in|every|for|about)\\s*$", RegexOption.IGNORE_CASE)
private val NOT_AFTER = Regex("^\\s*(?:from now|later|ago)\\b", RegexOption.IGNORE_CASE)

private fun inWord(title: String, m: MatchResult): Boolean {
    val before = title.getOrNull(m.range.first - 1)
    val after = title.getOrNull(m.range.last + 1)
    return before != null && (before.isLetterOrDigit() || before in ".,") || after?.isLetterOrDigit() == true
}

private fun lastLength(title: String): MatchResult? {
    var found: MatchResult? = null
    var m = LENGTH.find(title)
    while (m != null) {
        val joined = inWord(title, m)
        if (!joined) found = m
        val next = if (joined) m.range.first + 1 else m.range.last + 1
        m = if (next < title.length) LENGTH.find(title, next) else null
    }
    return found
}

private fun minutesIn(m: MatchResult): Int {
    val n = { i: Int -> m.groups[i]?.value?.replace(',', '.')?.toDoubleOrNull() }
    return (n(MINUTES_GROUP) ?: ((n(1) ?: 0.0) * HOUR_MIN + (n(2) ?: 0.0))).roundToInt()
}

// The title with its last length at the end as the estimate: "write doc 30m" is "write doc ~30m".
private fun lengthLast(title: String): String {
    val m = lastLength(title) ?: return title
    val before = title.substring(0, m.range.first)
    val after = title.substring(m.range.last + 1)
    val rest = oneLine("$before $after")
    val counts = !NOT_BEFORE.containsMatchIn(before) && !NOT_AFTER.containsMatchIn(after) &&
        rest.isNotEmpty() && estimateOf(rest) == null
    return minutesIn(m).takeIf { counts && it > 0 }?.let { "$rest ~${minutesText(it)}" } ?: title
}
