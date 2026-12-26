package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.dayPlus
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.isSlid
import no.pradhan.agentview.nativeapp.codex.same.countWord

// The tasks that kept sliding from day to day and wait for your answer: which they are, what Tasks and the thread ask
// about them, and what is said after each answer. The desktop has the same in old.rs; both run
// shared/fixtures/old-tasks.json.

// With more than this many there is one line in place of a question.
private const val MANY = 10

// Within a year of it a date needs no year.
private const val NO_YEAR_DAYS = 300L

const val WAITING = "Waiting for your answer"
const val WENT_THROUGH = "Every old task has an answer."
const val OLD_INTRO = "These were due while you were away. Tick some and say what should happen."

fun waitsForAnswer(r: Row) = !r.deleted && r.status == "suggested" && isSlid(r)

// The first day it was due.
fun slidSince(r: Row): Long = firstDue(r) ?: r.long("rolled_from") ?: r.at ?: 0L

// Those that wait, the oldest first.
fun oldTasks(items: List<Row>, profile: String?): List<Row> =
    items.filter { waitsForAnswer(it) && matchesProfile(profile, it) }
        .sortedWith(compareBy<Row> { slidSince(it) }.thenBy { it.key })

// What Tasks and the thread ask: about the oldest one, or one line for more than ten.
sealed interface OldAsk {
    data class One(val row: Row) : OldAsk
    data class Many(val n: Int, val oldest: Long) : OldAsk
}

fun oldAsk(items: List<Row>, profile: String?): OldAsk? {
    val all = oldTasks(items, profile)
    val first = all.firstOrNull() ?: return null
    return if (all.size > MANY) OldAsk.Many(all.size, slidSince(first)) else OldAsk.One(first)
}

private fun dated(at: Long, now: Long, form: String) =
    dayIn(at, if (daysFrom(now, at) < NO_YEAR_DAYS) at else now, form)

fun oldDate(at: Long, now: Long) = dated(at, now, "d MMMM")

fun oldMonth(at: Long, now: Long) = dated(at, now, "MMMM")

// The start of the month a time is in.
fun monthStart(at: Long) = dayPlus(at, 1L - dayIn(at, at, "d").toLong())

fun oldQuestion(r: Row, now: Long) =
    "It was first due on ${oldDate(slidSince(r), now)} and moved three times. Do you still want to do it?"

fun manyTitle(ask: OldAsk.Many) = "${ask.n} tasks were due while you were away"

fun manyLine(ask: OldAsk.Many, now: Long) = "The oldest is from ${oldDate(ask.oldest, now)}"

// What an answer does. shift is the day of Another day.
sealed interface OldAnswer {
    data object Drop : OldAnswer
    data object Today : OldAnswer
    data class Another(val shift: Shift) : OldAnswer
}

// The days of Another day.
val OTHER_DAYS = listOf(Shift.Tomorrow, Shift.NextWeek, Shift.Month)

// "tomorrow", "next week" or "13 February".
private fun dayOf(a: OldAnswer.Another, now: Long) = a.shift.said(now).removePrefix("Moved to ")

fun answerSaid(a: OldAnswer, n: Int, now: Long) = when (a) {
    OldAnswer.Drop -> if (n == 1) "Dropped" else "$n tasks dropped"
    OldAnswer.Today -> if (n == 1) "It is on today’s list" else "$n tasks moved to today"
    is OldAnswer.Another -> if (n == 1) "Moved to ${dayOf(a, now)}" else "$n tasks moved to ${dayOf(a, now)}"
}

// In the thread the line stands on its own, so it names the task.
fun answerSaid(a: OldAnswer, title: String, now: Long) = when (a) {
    OldAnswer.Drop -> "“$title” is dropped."
    OldAnswer.Today -> "“$title” is on your list for today."
    is OldAnswer.Another -> "“$title” is moved to ${dayOf(a, now)}."
}

// What the page says once nothing waits any more.
fun allAnswered(a: OldAnswer, n: Int, now: Long): String {
    val one = n == 1
    val who = if (one) "The task" else "The $n tasks"
    val (be, them) = if (one) "is" to "it" else "are" to "them"
    val what = when (a) {
        OldAnswer.Drop -> "$be dropped, and you find $them under Finished"
        OldAnswer.Today -> "$be on today’s list"
        is OldAnswer.Another -> "${if (one) "has" else "have"} moved to ${dayOf(a, now)}"
    }
    return "$WENT_THROUGH $who $what."
}

// Do today asks once more above ten.
fun asksAgain(a: OldAnswer, n: Int) = a == OldAnswer.Today && n > MANY

// today is how many tasks today has already.
fun againWords(today: Int): String {
    val only = "You can also tick only the ones that matter."
    val has = if (today == 1) "one task" else "${countWord(today).lowercase()} tasks"
    return if (today == 0) only else "You have $has today already. $only"
}

// One task is named, as its card may be gone or show the next one.
fun notSaved(titles: List<String>): String {
    val one = titles.singleOrNull()
    val tasks = one ?: "${countWord(titles.size)} tasks"
    val them = if (one != null) "it" else "them"
    return "$tasks could not be saved, because this phone could not write $them down."
}
