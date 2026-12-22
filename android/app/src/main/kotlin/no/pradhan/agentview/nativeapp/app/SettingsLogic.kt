package no.pradhan.agentview.nativeapp.app

// The words at the right of the rows in Settings.

fun noticesText(on: Set<NoticeKind>): String = when (on.size) {
    0 -> "Off"
    NoticeKind.entries.size -> "On"
    else -> NoticeKind.entries.filter { it in on }.joinToString { it.label }
}

// "22:00-07:00" as "22 to 07".
fun quietText(window: String): String = window.split("-").joinToString(" to ") { it.substringBefore(":") }
