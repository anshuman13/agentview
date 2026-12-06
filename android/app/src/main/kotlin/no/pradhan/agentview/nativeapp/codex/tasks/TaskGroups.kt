package no.pradhan.agentview.nativeapp.codex.tasks

// shared/tasks/taskGroups.ts: which Tasks list group a task sits in and the order of the groups.
const val SOURCE_MORE = 3

// Channel groups take the empty slot after Today.
private val FIXED = listOf("Today", "", "Direct messages", "Mail", "Later", "No date", "Done")

fun taskGroup(status: String?, at: Long?, groupName: String?, endOfToday: Long): String? = when {
    status == "done" -> "Done"
    status != "open" -> null
    at != null -> if (at < endOfToday) "Today" else "Later"
    else -> groupName?.trim()?.takeIf { it.isNotEmpty() } ?: "No date"
}

fun groupRank(name: String) = FIXED.indexOf(name).takeIf { it >= 0 } ?: 1

fun groupOrder(names: List<String>): List<String> =
    names.distinct().sortedWith(compareBy<String>({ groupRank(it) }, { it }))
