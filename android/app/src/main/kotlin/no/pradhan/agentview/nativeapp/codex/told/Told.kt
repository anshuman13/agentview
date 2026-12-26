package no.pradhan.agentview.nativeapp.codex.told

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile
import no.pradhan.agentview.nativeapp.codex.thread.cardIn
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// What you told Mordin to bring up and when: thread rows of kind tell, which hold until you take them back.

const val TELL = "tell"

@Serializable
data class Told(val about: String = "", @SerialName("when") val time: String = "")

fun toldIn(row: Row): Told? = cardIn<Told>(row)?.takeIf { it.about.isNotBlank() }

fun holds(row: Row) = !row.deleted && row.str("kind") == TELL && row.str("state") == "done"

// The newest first.
fun toldRows(thread: List<Row>, profile: String?): List<Row> =
    thread.filter { holds(it) && matchesProfile(profile, it) && toldIn(it) != null }.sortedByDescending { it.at }

private val DAY = DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH)

// "After 13:00. You said it on 13 January."
fun toldLine(row: Row): String {
    val day = DAY.format(Instant.ofEpochMilli(row.at ?: row.updatedAt).atZone(codexZone))
    return "${toldIn(row)?.time.orEmpty()}. You said it on $day."
}

// Mordin's line under what you said. One a later one took the place of still says what it was.
fun toldAnswer(row: Row): String = when (row.str("state")) {
    "done", "replaced" -> row.str("answer").orEmpty()
    else -> "Then I tell you about them as they come."
}

// False when it was not saved.
fun removeTold(store: CodexStore, row: Row, say: (String, (() -> Unit)?) -> Unit): Boolean {
    val done = store.update(row, mapOf("state" to "stopped"))
    if (done) say("Removed") { store.update(row, mapOf("state" to "done")) }
    return done
}
