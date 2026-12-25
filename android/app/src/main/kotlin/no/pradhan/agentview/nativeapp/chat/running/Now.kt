package no.pradhan.agentview.nativeapp.chat.running

import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.transcript.LOOK_TOOL
import no.pradhan.agentview.nativeapp.chat.transcript.OPEN_TOOL
import no.pradhan.agentview.nativeapp.chat.transcript.commandLabel
import no.pradhan.agentview.nativeapp.chat.transcript.isNoise
import no.pradhan.agentview.nativeapp.chat.transcript.relPath
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SessionInfo

// The last line of a chat that works: what it does now, and since when, or the command it waits for. The desktop's
// `chat/running/now.rs` runs the same cases (shared/fixtures/now-line.json). since is null when the server does not say
// when the turn began.
data class Now(val text: String, val since: Long?)

fun nowLine(session: SessionInfo?, events: List<ChatEvent>, cwd: String): Now? {
    if (session?.running != true) return waitedCommand(session)?.let { Now(shellLabel(it), it.startedAt) }
    val turn = session.turn?.startedAt
    return when {
        session.stopping -> Now("Stopping", turn)
        session.compacting -> Now("Compacting the conversation", turn)
        else -> turn?.let { doingNow(events, it, cwd) } ?: Now("Working", turn)
    }
}

// "12s", then whole minutes.
fun workTime(ms: Long): String {
    val s = (maxOf(ms, 0) + HALF_SECOND_MS) / SECOND_MS
    return when {
        s < MINUTE_S -> "${s}s"
        s < HOUR_S -> "${s / MINUTE_S}m"
        else -> "${s / HOUR_S}h ${s % HOUR_S / MINUTE_S}m"
    }
}

// The agent's own status in this turn, else its newest step without a result.
fun doingNow(events: List<ChatEvent>, from: Long, cwd: String): Now? {
    val ended = HashSet<String>()
    var step: Now? = null
    for (e in events.asReversed()) {
        if (e.kind == "tool_result") ended += e.toolUseId
        if (e.kind != "tool_use" || e.parent != null || e.at < from) continue
        if (e.name.endsWith("__set_status")) {
            val text = e.input.s("text").trim().removeSuffix(".")
            if (text.isNotEmpty()) return Now(text, e.at)
        } else if (step == null && !isNoise(e.name) && e.id !in ended) {
            step = Now(stepNow(e.name, e.input, cwd), e.at)
        }
    }
    return step
}

// A step as it happens: "Editing src/a.ts".
private fun stepNow(name: String, input: JsonObject, cwd: String): String =
    fileNow(name, input, cwd) ?: searchNow(name, input) ?: otherNow(name, input)

private fun fileNow(name: String, input: JsonObject, cwd: String): String? = when (name) {
    "Read" -> "Reading ${relPath(input.s("file_path"), cwd)}"
    "Edit", "MultiEdit" -> "Editing ${relPath(input.s("file_path"), cwd)}"
    "NotebookEdit" -> "Editing ${relPath(input.s("notebook_path"), cwd)}"
    "Write" -> "Writing ${relPath(input.s("file_path"), cwd)}"
    else -> null
}

private fun searchNow(name: String, input: JsonObject): String? = when (name) {
    "Grep" -> "Searching for \"${input.s("pattern")}\""
    "Glob", "LS" -> "Listing files"
    "WebFetch" -> "Fetching ${input.s("url").replace(Regex("^https?://"), "").removeSuffix("/")}"
    "WebSearch" -> "Searching the web for \"${input.s("query")}\""
    else -> null
}

private fun otherNow(name: String, input: JsonObject): String = when (name) {
    "Bash" -> input.s("description").ifEmpty { commandNow(input.s("command")) }
    "Agent", "Task" -> input.s("description").ifEmpty { "Starting an agent" }
    "SendMessage" -> "Messaging an agent"
    "Skill" -> "Loading the ${input.s("skill")} skill"
    "AskUserQuestion" -> "Asking you a question"
    "ExitPlanMode" -> "Proposing a plan"
    OPEN_TOOL -> "Opening ${input.s("path")}"
    LOOK_TOOL -> "Looking at the open page"
    else -> toolNow(name)
}

private fun toolNow(name: String): String {
    val (server, tool) = name.takeIf { it.startsWith("mcp__") }?.removePrefix("mcp__")?.split("__", limit = 2)
        ?.takeIf { it.size == 2 } ?: return "Using $name"
    return "Calling $tool ($server)"
}

private fun commandNow(command: String): String {
    val (verb, rest) = commandLabel(command)
    val first = verb.substringBefore(' ')
    return "${DOING[first] ?: first}${verb.removePrefix(first)} $rest"
}

private val DOING = mapOf(
    "Called" to "Calling",
    "Checked" to "Checking",
    "Committed" to "Committing",
    "Copied" to "Copying",
    "Deleted" to "Deleting",
    "Fetched" to "Fetching",
    "Installed" to "Installing",
    "Listed" to "Listing",
    "Looked" to "Looking",
    "Made" to "Making",
    "Managed" to "Managing",
    "Moved" to "Moving",
    "Pulled" to "Pulling",
    "Pushed" to "Pushing",
    "Ran" to "Running",
    "Read" to "Reading",
    "Rebased" to "Rebasing",
    "Searched" to "Searching",
    "Staged" to "Staging",
    "Stashed" to "Stashing",
    "Switched" to "Switching"
)

private const val HALF_SECOND_MS = 500L
private const val SECOND_MS = 1000L
private const val MINUTE_S = 60
private const val HOUR_S = 3600
