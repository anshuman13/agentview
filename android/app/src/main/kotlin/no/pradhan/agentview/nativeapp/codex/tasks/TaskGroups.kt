package no.pradhan.agentview.nativeapp.codex.tasks

// shared/tasks/taskGroups.ts: which Tasks list group a task sits in and the order of the groups.
const val SOURCE_MORE = 3
private val FIXED = mapOf("Today" to 0, "Direct messages" to 2, "Mail" to 3, "Later" to 4, "No date" to 5, "Done" to 6)

fun taskGroup(status: String?, at: Long?, groupName: String?, endOfToday: Long): String? = when {
    status == "done" -> "Done"
    status != "open" -> null
    at != null -> if (at < endOfToday) "Today" else "Later"
    else -> groupName?.trim()?.takeIf { it.isNotEmpty() } ?: "No date"
}

fun groupRank(name: String) = FIXED[name] ?: 1

fun groupOrder(names: List<String>): List<String> =
    names.distinct().sortedWith(compareBy<String>({ groupRank(it) }, { it }))
