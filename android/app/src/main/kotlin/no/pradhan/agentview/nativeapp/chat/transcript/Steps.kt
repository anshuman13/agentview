package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.chat.build.BUILD_TOOL
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.dollars
import no.pradhan.agentview.nativeapp.ops.Agent
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.isMarkdown

// Port of web/src/chat/steps.ts: the transcript items built from the flat event list.
@Immutable
sealed interface Item {
    val id: String

    @Immutable data class User(
        override val id: String,
        val text: String,
        val at: Long,
        val stopping: Boolean,
        val queued: Boolean,
        val voice: Boolean = false
    ) : Item

    @Immutable data class Assistant(override val id: String, val text: String, val streaming: Boolean) : Item

    @Immutable data class System(
        override val id: String,
        val text: String,
        val error: Boolean = false,
        val from: String? = null
    ) : Item

    @Immutable data class Step(override val id: String, val use: ChatEvent, val result: ChatEvent?) : Item

    @Immutable data class File(
        override val id: String,
        val path: String,
        val add: Int,
        val del: Int,
        val uses: List<ChatEvent>,
        val error: String?,
        val denied: Boolean,
        val pending: Boolean = false
    ) : Item

    @Immutable data class Agent(
        override val id: String,
        val use: ChatEvent,
        val result: ChatEvent?,
        val running: Boolean,
        val progress: String?,
        val steps: List<Item>
    ) : Item

    @Immutable data class Blocked(override val id: String, val ev: ChatEvent) : Item

    @Immutable data class Review(override val id: String, val ev: ChatEvent) : Item
}

const val CMD_PREVIEW = 160

private val NEWLINE_RUN = Regex("\\s*\\n\\s*")

fun cmdPreview(cmd: String): String = cmdPreviewSpans(cmd).joinToString("") { it.text }

// The collapsed Bash line as shell spans: a `$` prompt, newlines shown as ⏎, clamped to CMD_PREVIEW characters.
fun cmdPreviewSpans(cmd: String): List<ShellSpan> {
    val flat = shellTokens(cmd.trim()).map { it.copy(text = it.text.replace(NEWLINE_RUN, " \u23CE ")) }
    val out = mutableListOf(ShellSpan(ShellKind.OPERATOR, "$ "))
    var left = CMD_PREVIEW
    for (sp in flat) {
        if (left <= 0) break
        out += if (sp.text.length <= left) sp else sp.copy(text = sp.text.take(left))
        left -= sp.text.length
    }
    if (flat.sumOf { it.text.length } > CMD_PREVIEW) {
        out[out.size - 1] = out.last().let { it.copy(text = it.text.trimEnd()) }
        out += ShellSpan(ShellKind.TEXT, "\u2026")
    }
    return out
}

// Read output rows: the "N<tab>" or "N→" prefix, or null for a line without one, and the code after it.
private val READ_ROW = Regex("^(\\s*\\d+(?:\t|\u2192))(.*)$")

fun readRows(text: String): List<Pair<String?, String>> = text.split('\n').map { l ->
    READ_ROW.find(l)?.let { it.groupValues[1] to it.groupValues[2] } ?: (null to l)
}

data class Label(
    val verb: String,
    val obj: String,
    val mono: Boolean = false,
    val cmd: String? = null,
    val url: String? = null,
    val note: String? = null
)

enum class Tone { Read, Edit, Run, Web, Mcp, Agent, Other }

private val AGENT_TOOLS = setOf("Agent", "Task")
private val DENIED = Regex(
    "^(The user doesn't want to proceed|User denied this action|aborted\\b|Session closed|" +
        "The user sent a new message instead|\\w+ exited before this was answered)"
)

fun firstLine(text: String) = text.trim().lineSequence().firstOrNull() ?: ""

private val ROUND_TAIL = Regex("(?:^|\\n)[ \\t]*ROUND:[^\\n]*\\s*$", RegexOption.IGNORE_CASE)

// shared/workspace/edits.ts stripRound: the ROUND line a loop round or goal round ends its reply with is not shown.
fun stripRound(
    text: String
): String = ROUND_TAIL.find(text)?.let { text.substring(0, it.range.first).trimEnd() } ?: text

fun JsonObject.s(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: ""

fun isDenied(result: ChatEvent?) = result != null && result.isError && DENIED.containsMatchIn(result.text.trim())

fun relPath(p: String, cwd: String): String = when {
    cwd.isEmpty() -> p
    p == cwd -> "."
    p.startsWith("$cwd/") -> p.substring(cwd.length + 1)
    else -> p
}

fun duration(ms: Long): String = when {
    ms < SECOND_MS -> ""
    ms < MINUTE_MS -> "${Math.round(ms / SECOND_MS.toDouble())}s"
    ms < HOUR_MS -> "${Math.round(ms / MINUTE_MS.toDouble())}m"
    else -> "${Math.round(ms / HOUR_MS.toDouble())}h"
}

const val ALARM_TOOL = "mcp__agentview__phone_alarm"
const val OPEN_TOOL = "mcp__agentview__open_file"

enum class AlarmTone { Pending, Ok, Error }

data class AlarmCardText(val time: String, val label: String, val status: String, val tone: AlarmTone)

private val alarmWeekday = Regex("^Set on the phone for (\\w+);")

// web steps.ts alarmCard: what the alarm card shows for a phone_alarm call.
fun alarmCard(use: ChatEvent, result: ChatEvent?, running: Boolean): AlarmCardText {
    val time = use.input.s("time")
    val label = use.input.s("label").trim()
    if (result == null) {
        return if (running) {
            AlarmCardText(
                time,
                label,
                "Setting on the phone",
                AlarmTone.Pending
            )
        } else {
            AlarmCardText(time, label, "Not set", AlarmTone.Error)
        }
    }
    return when {
        result.text.startsWith("Set on the phone") -> {
            val weekday = alarmWeekday.find(result.text)?.groupValues?.get(1)
            AlarmCardText(
                time,
                label,
                "This alarm was set on your device" + (if (weekday != null) " \u00B7 Repeats every $weekday" else ""),
                AlarmTone.Ok
            )
        }
        result.text.startsWith(
            "Sent to the phone as a notification"
        ) -> AlarmCardText(time, label, "Sent to your phone: tap the notification to set it", AlarmTone.Ok)
        else -> AlarmCardText(time, label, result.text, AlarmTone.Error)
    }
}

private val PUSH = Regex("(?:^|[;&|(\\n])\\s*git\\s+push\\b([^;&|\\n]*)")
private val PR_CREATE = Regex("(?:^|[;&|(\\n])\\s*gh\\s+pr\\s+create\\b")
private val PR_URL = Regex("https://github\\.com/[^\\s/]+/[^\\s/]+/pull/(\\d+)")

// web steps.ts shipStep: a Bash call that pushes a branch or opens a PR, named by what it did ("Pushed main", "Created
// PR #6").
fun shipStep(command: String, result: ChatEvent? = null): Label? {
    if (result?.isError == true) return null
    if (PR_CREATE.containsMatchIn(command)) {
        val m = result?.let { PR_URL.find(it.text) }
        return if (m != null) Label("Created", "PR #${m.groupValues[1]}", url = m.value) else Label("Created", "a PR")
    }
    val push = PUSH.find(command) ?: return null
    val ref = push.groupValues[1].trim().split(
        Regex("\\s+")
    ).filter { it.isNotEmpty() && !it.startsWith("-") }.getOrElse(1) { "" }
    val branch = ref.substring(ref.lastIndexOf(':') + 1).removePrefix("refs/heads/")
    return Label("Pushed", if (branch.isNotEmpty() && branch != "HEAD") branch else "the branch")
}

// web steps.ts planStep: a proposed plan by its first line, with Approved or Not approved once answered.
fun planStep(plan: String, result: ChatEvent?): Label {
    val title = plan.lines().map {
        it.replace(Regex("^\\s*#+\\s*"), "").replace("**", "").trim()
    }.firstOrNull { it.isNotEmpty() } ?: ""
    val note = result?.let { if (it.isError) "Not approved" else "Approved" }
    return if (title.isNotEmpty()) {
        Label(
            "Proposed plan",
            "\u201c$title\u201d",
            note = note
        )
    } else {
        Label("Proposed", "a plan", note = note)
    }
}

fun stepLabel(name: String, input: JsonObject, cwd: String = "", result: ChatEvent? = null): Label {
    fun rel(k: String) = relPath(input.s(k), cwd)
    val inDir = if (input.s("path").isNotEmpty() && rel("path") != ".") rel("path") else ""
    when (name) {
        "Read" -> return Label("Read", rel("file_path"))
        "Edit", "MultiEdit" -> return Label("Edited", rel("file_path"))
        "NotebookEdit" -> return Label("Edited", rel("notebook_path"))
        "Write" -> return Label("Wrote", rel("file_path"))
        "Grep" -> return Label("Searched", "\"${input.s("pattern")}\" in ${inDir.ifEmpty { "the project" }}")
        "Glob" -> return Label("Listed", if (inDir.isNotEmpty()) "$inDir/${input.s("pattern")}" else input.s("pattern"))
        "LS" -> return Label("Listed", "${inDir.ifEmpty { "." }}/")
        "Bash" -> {
            val cmd = input.s("command")
            val desc = input.s("description")
            return shipStep(cmd, result)?.copy(cmd = cmd)
                ?: if (desc.isNotEmpty()) Label("", desc, cmd = cmd) else Label("Ran", firstLine(cmd), mono = true)
        }
        "WebFetch" -> return Label("Fetched", input.s("url").replace(Regex("^https?://"), "").removeSuffix("/"))
        "WebSearch" -> return Label("Searched the web for", "\"${input.s("query")}\"")
        "Agent", "Task" -> return Label("Delegated", input.s("description"))
        "SendMessage" -> return Label("Messaged agent", input.s("summary").ifEmpty { input.s("to") })
        "TodoWrite" -> return Label("Updated", "the to-do list")
        "AskUserQuestion" -> return Label("Asked", "you a question")
        "Skill" -> return Label("Loaded", "the ${input.s("skill")} skill")
        "ToolSearch" -> return Label("Looked up", "tools for \"${input.s("query")}\"")
        "Advisor" -> return Label("Consulted", "the advisor")
        ALARM_TOOL -> return Label("Set", "an alarm")
        BUILD_TOOL -> return Label("Started", "a build")
        OPEN_TOOL -> return Label("Opened", input.s("path"))
        "ExitPlanMode" -> return planStep(input.s("plan"), result)
        "EnterPlanMode" -> return Label("Entered", "plan mode")
    }
    if (name.startsWith("mcp__")) {
        val parts = name.split("__")
        return Label("Called", "${parts.drop(2).joinToString("__")} (${parts.getOrElse(1) { "" }})")
    }
    return Label("Used", name)
}

private val TONES = mapOf(
    "Read" to Tone.Read, "Grep" to Tone.Read, "Glob" to Tone.Read, "LS" to Tone.Read, "ToolSearch" to Tone.Read,
    "Edit" to Tone.Edit, "MultiEdit" to Tone.Edit, "Write" to Tone.Edit, "NotebookEdit" to Tone.Edit,
    "Bash" to Tone.Run, "WebFetch" to Tone.Web, "WebSearch" to Tone.Web, "SendMessage" to Tone.Agent,
)

fun stepTone(name: String): Tone = TONES[name] ?: if (name.startsWith("mcp__")) Tone.Mcp else Tone.Other

private val MORE = Regex("\\n… (\\d+) more lines$")

private fun lines(v: String): Int {
    if (v.isEmpty()) return 0
    val m = MORE.find(v)
    return v.split('\n').size - (if (v.endsWith("\n")) 1 else 0) + (if (m != null) m.groupValues[1].toInt() - 1 else 0)
}

// The old and new text of each edit of an edit tool call, or null for other tools.
fun editPairs(name: String, input: JsonObject): List<Pair<String, String>>? = when (name) {
    "Write" -> listOf("" to input.s("content"))
    "Edit" -> listOf(input.s("old_string") to input.s("new_string"))
    "MultiEdit" -> (input["edits"] as? JsonArray)?.mapNotNull {
        (it as? JsonObject)?.let { e -> e.s("old_string") to e.s("new_string") }
    } ?: emptyList()
    else -> null
}

// shared/workspace/edits.ts editCount: added and removed lines of an edit tool call, or null for other tools.
fun editCount(name: String, input: JsonObject): Pair<Int, Int>? = when (name) {
    "Write" -> lines(input.s("content")) to 0
    "Edit" -> lines(input.s("new_string")) to lines(input.s("old_string"))
    "MultiEdit" -> {
        val edits = (input["edits"] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()
        edits.sumOf { lines(it.s("new_string")) } to edits.sumOf { lines(it.s("old_string")) }
    }
    else -> null
}

// shared/workspace/edits.ts editMarks: the added and removed counts as "+12" and "\u22123", each empty when 0.
fun editMarks(add: Int, del: Int) = (if (add > 0) "+$add" else "") to (if (del > 0) "\u2212$del" else "")

// Dollars of one turn's result, from its tokens and the price table (web shared/finance/cost.ts resultCost).
fun resultCost(e: ChatEvent) = if (e.kind == "result") dollars(e.tokens) else 0.0

fun chatCost(events: List<ChatEvent>): Double {
    var total = 0.0
    for (e in events) total += resultCost(e)
    return total
}

fun buildTranscript(events: List<ChatEvent>): List<Item> {
    val results = HashMap<String, ChatEvent>()
    val children = HashMap<String, MutableList<ChatEvent>>()
    val resumed = HashMap<String, Long>()
    val progress = HashMap<String, String>()
    for (e in events) {
        if (e.kind == "agent") progress[e.toolUseId] = e.progress.orEmpty()
        if (e.kind == "tool_result") results[e.toolUseId] = e
        if (e.kind == "tool_use" && e.agent != null) resumed[e.agent] = e.at
        val parent = if (e.kind == "tool_use" || e.kind == "tool_result" || e.kind == "assistant") e.parent else null
        if (parent != null && parent != e.id) children.getOrPut(parent) { mutableListOf() }.add(e)
    }
    val top = events.filter { it.parent == null }.toMutableList()
    val ids = events.mapTo(HashSet()) { it.id }
    for ((id, list) in children) {
        if (id in ids) continue
        val at = top.indexOfFirst { it.at > list[0].at }
        top.add(if (at < 0) top.size else at, orphanAgent(id, list[0].at))
        val back = list.find { it.kind == "tool_use" && it.name == HANDBACK }
        if (back != null && id !in results) {
            results[id] = ChatEvent(
                id = "$id:back",
                kind = "tool_result",
                toolUseId = id,
                text = "",
                isError = false,
                at = back.at
            )
        }
    }
    return itemsFrom(top, results, children, resumed, progress)
}

// Steps of a sub-agent whose Agent call is on an earlier page get a stand-in for that call.
private const val HANDBACK = "SubagentHandback"

private const val STAND_IN = "Sub-agent started earlier"

private fun orphanAgent(id: String, at: Long) =
    ChatEvent(
        id = id,
        kind = "tool_use",
        at = at,
        name = "Agent",
        input = JsonObject(mapOf("description" to JsonPrimitive(STAND_IN)))
    )

// Whether an Agent call is the stand-in for one on an earlier page.
fun standIn(use: ChatEvent) = use.input.size == 1 && use.input.s("description") == STAND_IN

// open holds the agent calls being expanded, so a step that names an ancestor as its parent cannot loop.
private fun itemsFrom(
    events: List<ChatEvent>,
    results: Map<String, ChatEvent>,
    children: Map<String, List<ChatEvent>>,
    resumed: Map<String, Long>,
    progress: Map<String, String>,
    open: Set<String> = emptySet()
): List<Item> {
    val items = mutableListOf<Item>()
    for (e in events) {
        when {
            e.kind == "user" -> items += Item.User(e.id, e.text, e.at, e.stopping, e.queued, e.voice)
            e.kind == "assistant" -> stripRound(
                e.text
            ).let { if (it.isNotBlank()) items += Item.Assistant(e.id, it, e.streaming) }
            e.kind == "system" -> items += Item.System(e.id, e.text, e.error, e.from)
            e.kind == "blocked" -> items += Item.Blocked(e.id, e)
            e.kind == "review" -> items += Item.Review(e.id, e)
            e.kind == "tool_use" && !e.name.endsWith("__set_status") -> {
                val result = results[e.id]
                val count = editCount(e.name, e.input)
                val path = e.input.s("file_path")
                if (e.name in AGENT_TOOLS) {
                    val running = result == null || (resumed[e.id] ?: 0) > result.at
                    items += Item.Agent(
                        e.id, e, result, running,
                        progress[e.id]?.ifEmpty {
                            null
                        },
                        if (e.id in open) {
                            emptyList()
                        } else {
                            itemsFrom(children[e.id] ?: emptyList(), results, children, resumed, progress, open + e.id)
                        }
                    )
                } else if (count == null || path.isEmpty()) {
                    items += Item.Step(e.id, e, result)
                } else {
                    val error = if (result?.isError == true) {
                        (
                            if (isDenied(
                                    result
                                )
                            ) {
                                "Denied"
                            } else {
                                firstLine(result.text)
                            }
                            )
                    } else {
                        null
                    }
                    val prev = items.lastOrNull()
                    if (error == null && prev is Item.File && prev.path == path && prev.error == null) {
                        items[items.lastIndex] = prev.copy(
                            uses = prev.uses + e,
                            add = prev.add + count.first,
                            del = prev.del + count.second,
                            pending = result == null
                        )
                    } else {
                        val adds = if (error != null) 0 else count.first
                        val dels = if (error != null) 0 else count.second
                        items += Item.File(e.id, path, adds, dels, listOf(e), error, isDenied(result), result == null)
                    }
                }
            }
        }
    }
    return items
}

fun isDocFile(path: String) = isMarkdown(path)

// web steps.ts docCards: the item holding each Markdown file's doc card, its latest successful write or edit. Memory
// files stay in the work fold for its Remembered chip.
fun docCardIds(items: List<Item>): Set<String> {
    val latest = LinkedHashMap<String, String>()
    for (it in items) {
        if (it is Item.File && it.error == null && isDocFile(it.path) && !MEMORY_FILE.containsMatchIn(it.path)) {
            latest[it.path] = it.id
        }
    }
    return latest.values.toSet()
}

// Slack-style day dividers: the label to draw above each prompt that starts a new day. A chat that stays within today
// gets none.
fun dayDividers(items: List<Item>, now: Long, zone: java.time.ZoneId = codexZone): Map<String, String> {
    val today = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val out = HashMap<String, String>()
    var prev: java.time.LocalDate? = null
    for (it in items) {
        if (it !is Item.User || it.at <= 0) continue
        val day = java.time.Instant.ofEpochMilli(it.at).atZone(zone).toLocalDate()
        if (day != prev && (prev != null || day != today)) {
            out[it.id] = when {
                day == today -> "Today"
                day == today.minusDays(1) -> "Yesterday"
                day.year == today.year ->
                    java.time.format.DateTimeFormatter.ofPattern("EEEE d MMMM", java.util.Locale.ENGLISH).format(day)
                else ->
                    java.time.format.DateTimeFormatter.ofPattern("d MMMM yyyy", java.util.Locale.ENGLISH).format(day)
            }
        }
        prev = day
    }
    return out
}

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

// web/src/chat/transcript/rows/steps.ts sentAt: Just now, 5m, 2h, then the date.
fun sentAt(at: Long, now: Long, zone: java.time.ZoneId = codexZone): String {
    if (at <= 0) return ""
    val m = maxOf(0L, (now - at) / MINUTE_MS)
    if (m < 1) return "Just now"
    if (m < MINUTES_PER_HOUR) return "${m}m"
    if (m < MINUTES_PER_DAY) return "${m / MINUTES_PER_HOUR}h"
    val d = java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    val day = "${d.dayOfMonth} ${MONTHS[d.monthValue - 1]}"
    return if (d.year == java.time.Instant.ofEpochMilli(now).atZone(zone).year) day else "$day ${d.year}"
}

// The day label each row falls under, for the date pill shown while scrolling. Rows before the first divider have none.
fun dayOfRows(items: List<Item>, days: Map<String, String>): Map<String, String> {
    val out = HashMap<String, String>()
    var label: String? = null
    for (it in items) {
        days[it.id]?.let { d -> label = d }
        label?.let { l -> out[it.id] = l }
    }
    return out
}

// The count line under a rewind's file list (web steps.ts rewindTotal).
fun rewindTotal(n: Int) = if (n == 0) "No file changes" else "$n ${if (n == 1) "file" else "files"} changed"

val RESTORE_LABEL = mapOf(
    "code" to "Code only",
    "conversation" to "Conversation only",
    "both" to "Code and conversation"
)

val TRANSCRIPT_VIEWS = listOf("normal" to "Normal", "thinking" to "Thinking", "verbose" to "Verbose")

// Whether a fold starts open under the Default transcript view (web steps.ts foldOpen): Thinking keeps the thought line
// after the turn ends, Verbose also opens each tool step.
fun foldOpen(view: String, fold: String): Boolean =
    if (fold == "thinking") view == "thinking" || view == "verbose" else view == "verbose"

// The transcript view a chat shows (web steps.ts chatTranscriptView): its own pick from the chat menu, else the
// Settings default.
fun chatTranscriptView(picks: Map<String, String>, chat: String, fallback: String): String {
    val known = TRANSCRIPT_VIEWS.map { it.first }
    val pick = picks[chat]?.takeIf { it in known } ?: fallback
    return if (pick in known) pick else "normal"
}

data class RestorePlan(val choices: List<String>, val files: Boolean, val fork: Boolean)

// What the Rewind confirm offers and does (web steps.ts restorePlan): the conversation options fork from the reply
// before the prompt, so they need a provider that forks and a reply to fork from.
fun restorePlan(choice: String, canFork: Boolean, hasBefore: Boolean): RestorePlan {
    val choices = if (canFork && hasBefore) listOf("code", "conversation", "both") else listOf("code")
    val picked = if (choice in choices) choice else "code"
    return RestorePlan(choices, picked != "conversation", picked != "code")
}

// The last reply before a prompt, where a conversation rewind forks from (web steps.ts replyBefore).
fun replyBefore(items: List<Item>, promptId: String): String? {
    var reply: String? = null
    for (it in items) {
        if (it.id == promptId) return reply
        if (it is Item.Assistant) reply = it.id
    }
    return null
}

// The last reply of each prompt that changed files, with the prompt a rewind goes back to (web steps.ts rewindReplies).
fun rewindReplies(items: List<Item>): Map<String, Item.User> {
    val out = HashMap<String, Item.User>()
    var prompt: Item.User? = null
    var reply: String? = null
    var changed = false
    fun flush() {
        val p = prompt
        val r = reply
        if (p != null && r != null && changed) out[r] = p
    }
    for (it in items) when {
        it is Item.User -> {
            flush()
            prompt = it
            reply = null
            changed = false
        }
        it is Item.Assistant -> reply = it.id
        it is Item.File && it.error == null && !it.denied -> changed = true
    }
    flush()
    return out
}

// True while a turn runs and nothing has come back since the last sent prompt: the reply start shows the working mark.
private val DOING =
    mapOf(
        "Read" to "Reading",
        "Edited" to "Editing",
        "Wrote" to "Writing",
        "Searched" to "Searching",
        "Listed" to "Listing",
        "Ran" to "Running",
        "Fetched" to "Fetching",
        "Searched the web for" to "Searching the web for",
        "Delegated" to "Delegating",
        "Called" to "Calling",
        "Used" to "Using",
        "Looked up" to "Looking up",
        "Loaded" to "Loading",
        "Pushed" to "Pushing",
        "Created" to "Creating"
    )

// The step a running turn is on, named as it happens ("Running npm test…"), or "" when none waits on a result (web
// steps.ts runningStep).
// A finished step stays named ("Ran npm test") until the next one starts, so a fast tool does not flash by.
fun runningStep(items: List<Item>, cwd: String = ""): String {
    for (it in items.asReversed()) {
        val (use, running) = when (it) {
            is Item.Step -> it.use to (it.result == null)
            is Item.Agent -> it.use to it.running
            is Item.File -> it.uses.last() to it.pending
            else -> null to false
        }
        if (use == null || use.name.endsWith("__set_status")) continue
        val l = stepLabel(use.name, use.input, cwd)
        if (!running) return listOf(l.verb, l.obj).filter { it.isNotEmpty() }.joinToString(" ")
        return listOf(DOING[l.verb] ?: l.verb, l.obj).filter { it.isNotEmpty() }.joinToString(" ") + "\u2026"
    }
    return ""
}

// The last reply of each finished turn, when nothing follows it in the turn: the answers that get a Copy action.
// A prompt, a loop or goal round or a system line ends a turn, and the running turn gets none yet.
fun turnAnswers(items: List<Item>, running: Boolean = false): Set<String> {
    val out = HashSet<String>()
    var last: Item? = null
    fun flush() { (last as? Item.Assistant)?.takeIf { !it.streaming }?.let { out.add(it.id) } }
    for (it in items) {
        if (it is Item.User || it is Item.System) {
            flush()
            last = null
        } else {
            last = it
        }
    }
    if (!running) flush()
    return out
}

// Replies that arrived after the reader scrolled up, for the Jump to latest button.
fun newReplies(items: List<Item>, lastSeenId: String): Int {
    val i = items.indexOfFirst { it.id == lastSeenId }
    return if (i < 0) 0 else items.drop(i + 1).count { it is Item.Assistant && !it.streaming }
}

// Slack-style New line: the first reply or step that arrived after this phone last showed the chat and before it was
// opened.
fun newMarker(items: List<Item>, ats: Map<String, Long>, seen: Long, openedAt: Long): String? {
    if (seen <= 0) return null
    return items.firstOrNull { it !is Item.User && (ats[it.id] ?: 0L).let { at -> at > seen && at <= openedAt } }?.id
}

// The New line a chat opens at: only when a finished reply sits at or after it; web steps.ts openAtNew says the same.
fun openAtNew(items: List<Item>, newId: String?): String? {
    val at = items.indexOfFirst { it.id == newId }
    return if (at >= 0 && items.drop(at).any { it is Item.Assistant && !it.streaming }) newId else null
}

private fun lastReplyEvent(events: List<ChatEvent>) = events.lastOrNull {
    it.kind == "assistant" && it.parent == null && it.text.isNotBlank()
}

// When the last top-level assistant reply came, or null when there is none or it has no time.
fun lastReplyAt(events: List<ChatEvent>): Long? = lastReplyEvent(events)?.at?.takeIf { it > 0 }

private val EXPLORE = setOf("Read", "Grep", "Glob", "LS")

fun exploreRunsOf(rows: List<Pair<String?, Boolean>>, min: Int = 3): List<IntRange> {
    val runs = mutableListOf<IntRange>()
    var start = -1
    fun close(end: Int) {
        if (start >= 0 && end - start >= min) runs += start until end
        start = -1
    }
    rows.forEachIndexed { i, (name, ok) -> if (name in EXPLORE && ok) { if (start < 0) start = i } else close(i) }
    close(rows.size)
    return runs
}

fun exploreLabelOf(names: List<String>): String {
    val reads = names.count { it == "Read" }
    val searches = names.size - reads
    return listOfNotNull(
        if (reads > 0) plural(reads, "file") else null,
        if (searches > 0) plural(searches, "search", "searches") else null,
    ).joinToString(", ")
}

// Runs of at least min finished Read, Grep, Glob and LS steps in a row, keyed by the first step's id, so the
// transcript folds each into one Explored row like Slack's compact message groups.
fun exploreRuns(items: List<Item>, min: Int = 3): Map<String, List<Item.Step>> {
    val rows = items.map {
        (it as? Item.Step)?.use?.name to (it is Item.Step && it.result != null && !it.result.isError)
    }
    return exploreRunsOf(rows, min).associate { items[it.first].id to items.slice(it).filterIsInstance<Item.Step>() }
}

fun exploreLabel(steps: List<Item.Step>) = exploreLabelOf(steps.map { it.use.name })

private const val SECOND_MS = 1000L
private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 3_600_000L
private const val MINUTES_PER_HOUR = 60
private const val MINUTES_PER_DAY = 1440
