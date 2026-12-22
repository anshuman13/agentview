package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.graphics.Color
import no.pradhan.agentview.nativeapp.ui.colors.AvColors

// Page key to Codex area, checked by shared/fixtures/area.json.
private val AREA_BY_KEY = mapOf(
    "today" to "task", "overview" to "task", "tasks" to "task", "summary" to "task",
    "meetings" to "meeting", "wiki" to "knowledge", "jobs" to "job", "travel" to "travel", "finance" to "finance",
)

fun areaOf(key: String): String? = AREA_BY_KEY[key]

fun areaHue(key: String, av: AvColors): Color? = when (areaOf(key)) {
    "task" -> av.cTask
    "meeting" -> av.cMeeting
    "knowledge" -> av.cKnowledge
    "job" -> av.cJob
    "travel" -> av.cTravel
    "finance" -> av.cFinance
    else -> null
}
