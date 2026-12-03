package no.pradhan.agentview.nativeapp.codex

// Overview rules shared with web shared/overview.ts, over plain rows; tested from shared/fixtures.
data class PlainRow(val key: String, val at: Long?, val endsAt: Long? = null, val status: String? = null)

data class UpNextPick(val meeting: String?, val task: String?, val lead: String?)

private const val SOON = 60 * 60_000L

// Up next: the next meeting today that has not ended leads when it is live or starts within 60 minutes; otherwise the
// first open task due today with a time at or after now leads and the meeting follows. Undated and overdue tasks never show.
fun upNext(meetings: List<PlainRow>, tasks: List<PlainRow>, now: Long): UpNextPick {
    val meeting = meetings.filter { it.at != null && (it.endsAt ?: it.at) > now }.minByOrNull { it.at!! }
    val task = tasks.filter { (it.status ?: "open") == "open" && it.at != null && it.at >= now }.minByOrNull { it.at!! }
    val lead = if (meeting != null && (meeting.at!! - now <= SOON || task == null)) "meeting" else if (task != null) "task" else null
    return UpNextPick(meeting?.key, task?.key, lead)
}
