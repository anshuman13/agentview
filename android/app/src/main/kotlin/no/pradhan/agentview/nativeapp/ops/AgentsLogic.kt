package no.pradhan.agentview.nativeapp.ops

import androidx.compose.runtime.Immutable
import no.pradhan.agentview.nativeapp.chat.transcript.AgentNames
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.buildTranscript
import no.pradhan.agentview.nativeapp.chat.transcript.firstLine
import no.pradhan.agentview.nativeapp.chat.transcript.isDenied
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.transcript.standIn
import no.pradhan.agentview.nativeapp.chat.transcript.stepLabel
import no.pradhan.agentview.nativeapp.chat.transcript.withLive
import no.pradhan.agentview.nativeapp.codex.tasks.firstLine
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.TurnMeter
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.plural

// Port of web/src/sessions/agents.ts: the sub-agents of a chat, newest first in the list.
@Immutable
data class Agent(
    val id: String,
    val item: Item.Agent,
    val info: ChatEvent?,
    val description: String,
    val type: String,
    val model: String?,
    val prompt: String,
    val status: String,
    val startedAt: Long,
    val endedAt: Long?,
    val lastStep: String,
    val lastAt: Long,
    val group: String? = null,
)

private fun stepText(it: Item?): String = when (it) {
    is Item.Step -> stepLabel(
        it.use.name,
        it.use.input
    ).let { l -> listOf(l.verb, l.obj).filter { s -> s.isNotEmpty() }.joinToString(" ") }
    is Item.Agent -> stepLabel(
        it.use.name,
        it.use.input
    ).let { l -> listOf(l.verb, l.obj).filter { s -> s.isNotEmpty() }.joinToString(" ") }
    is Item.File -> "Edited ${it.path.substringAfterLast('/')}"
    is Item.Assistant -> firstLine(it.text)
    is Item.System -> firstLine(it.text)
    else -> ""
}

private fun agentOf(it: Item.Agent, info: ChatEvent?, lastAt: Long): Agent {
    val use = it.use
    val result = it.result
    val running = it.running && !(info != null && info.status != "running" && result == null)
    val ended = when {
        result?.stopped == true || isDenied(result) -> "stopped"
        result?.isError == true -> "failed"
        else -> "done"
    }
    return Agent(
        id = use.id,
        item = it,
        info = info,
        description = info?.description?.ifEmpty { null } ?: use.input.s("description").ifEmpty { "Sub-agent" },
        type = info?.subagentType?.ifEmpty { null } ?: use.input.s("subagent_type").ifEmpty { "general-purpose" },
        model = info?.model ?: use.input.s("model").ifEmpty { null },
        prompt = info?.prompt?.ifEmpty { null } ?: use.input.s("prompt"),
        status = when {
            running -> "running"
            info != null && info.status != "running" && info.status.isNotEmpty() -> info.status
            else -> ended
        },
        startedAt = info?.startedAt?.takeIf { it > 0 } ?: use.at,
        endedAt = if (running) null else info?.endedAt ?: result?.at,
        lastStep = stepText(it.steps.lastOrNull()),
        lastAt = maxOf(lastAt, use.at),
        group = info?.group,
    )
}

fun buildAgents(events: List<ChatEvent>, items: List<Item> = buildTranscript(events)): List<Agent> {
    val info = HashMap<String, ChatEvent>()
    val lastAt = HashMap<String, Long>()
    for (e in events) {
        if (e.kind == "agent") {
            info[e.toolUseId] = e
        } else if (e.parent != null) lastAt[e.parent] = maxOf(lastAt[e.parent] ?: 0, e.at)
    }
    val out = mutableListOf<Agent>()
    fun walk(items: List<Item>) {
        for (it in items) {
            if (it !is Item.Agent) continue
            out += agentOf(it, info[it.id], lastAt[it.id] ?: 0)
            walk(it.steps)
        }
    }
    walk(items)
    return out
}

// The agents with the live list's true start, also when their Agent call is not loaded; web agents.ts buildAgents
// says the same.
fun withLiveAgents(agents: List<Agent>, live: List<LiveAgent>): List<Agent> = if (live.isEmpty()) {
    agents
} else {
    agents.map { a ->
        val l = live.firstOrNull { it.id == a.id } ?: return@map a
        val n = withLive(
            AgentNames(a.startedAt, a.description, a.type),
            a.info != null || !standIn(a.item.use),
            AgentNames(l.startedAt, l.description, l.type),
        )
        a.copy(startedAt = n.startedAt, description = n.description, type = n.type)
    }
}

fun reportText(a: Agent): String {
    val r = a.item.result
    if (r != null && r.text.isNotEmpty()) return r.text
    if (a.status == "failed" || a.status == "stopped") return a.info?.progress ?: "Agent ${a.status}"
    return "(no report)"
}

private val SUMMARY_LEAD = Regex("^[#\\-*>\\s]+")

// The one line a transcript agent box shows under its header; web agents.ts agentSummary says the same.
fun agentSummary(it: Item.Agent): String {
    val result = it.result
    if (it.running) return it.progress ?: stepText(it.steps.lastOrNull()).ifEmpty { "Starting\u2026" }
    val stopped = result?.stopped == true || isDenied(result)
    if (stopped || result?.isError == true) {
        return firstLine(
            result?.text ?: ""
        ).ifEmpty { it.progress ?: if (stopped) "Agent stopped" else "Agent failed" }
    }
    val line = result?.text.orEmpty().lineSequence().map { l ->
        l.trim().replace(
            SUMMARY_LEAD,
            ""
        )
    }.firstOrNull { l -> l.isNotEmpty() }
    return line?.take(REPORT_MAX) ?: "No report"
}

private const val REPORT_MAX = 200
private const val ELAPSED_SECOND_MS = 1000
private const val ELAPSED_MINUTE_S = 60
private const val ELAPSED_HOUR_S = 3600
private const val TOKENS_K = 1000
private const val TOKENS_ONE_DECIMAL_BELOW = 10_000

fun elapsed(ms: Long): String {
    val s = maxOf(0L, Math.round(ms / ELAPSED_SECOND_MS.toDouble()))
    return when {
        s < ELAPSED_MINUTE_S -> "${s}s"
        s < ELAPSED_HOUR_S -> "${s / ELAPSED_MINUTE_S}m ${s % ELAPSED_MINUTE_S}s"
        else -> "${s / ELAPSED_HOUR_S}h ${(s % ELAPSED_HOUR_S) / ELAPSED_MINUTE_S}m"
    }
}

fun tokensText(n: Long): String = if (n < TOKENS_K) {
    "$n tokens"
} else {
    String.format(
        java.util.Locale.US,
        if (n < TOKENS_ONE_DECIMAL_BELOW) "%.1fk tokens" else "%.0fk tokens",
        n / TOKENS_K.toDouble()
    )
}

// "6s · 280 tokens" beside the working dots; the tokens are left out until the model has streamed some (web agents.ts
// turnMeter).
fun turnMeter(turn: TurnMeter?, now: Long): String =
    if (turn == null) {
        ""
    } else {
        listOfNotNull(
            elapsed(now - turn.startedAt),
            if (turn.tokens > 0) tokensText(turn.tokens) else null
        ).joinToString(" · ")
    }

fun agentMeta(a: Agent, now: Long): String = listOfNotNull(
    a.type,
    a.model,
    elapsed((a.endedAt ?: now) - a.startedAt),
    a.info?.usage?.let { tokensText(it.tokens) },
    a.info?.usage?.let { plural(it.toolUses, "tool use") },
    if (a.info?.background == true) "background" else null,
).joinToString(" · ")

// A workflow's agents group by their phase, the stages of the run, in the order the stages started.
fun agentGroups(agents: List<Agent>): List<Pair<String?, List<Agent>>> {
    val runs = agents.mapNotNull { it.group }.toSet().size
    fun stage(a: Agent): String? = a.group?.let { g ->
        val phase = a.type.takeIf { it != "general-purpose" }.orEmpty()
        if (phase.isEmpty()) g else if (runs > 1) "$g · $phase" else phase
    }
    val list = agents.reversed()
    return agents.map(::stage).distinct().map { s -> s to list.filter { stage(it) == s } }.sortedBy { it.first != null }
}

fun agentTrailing(a: Agent, now: Long): String {
    val took = elapsed((a.endedAt ?: now) - a.startedAt)
    val usage = a.info?.usage
    return if (a.group != null && usage != null) "$took · ${tokensText(usage.tokens)}" else took
}

fun agentRowMeta(a: Agent): String = listOf(
    if (a.group != null) a.status.replaceFirstChar { it.uppercase() } else a.status,
    if (a.item.steps.isNotEmpty()) plural(a.item.steps.size, "step") else "",
    (if (a.status == "running") a.info?.progress else null) ?: a.lastStep,
).filter { it.isNotEmpty() }.joinToString(" · ")

// The Agents button badge: the running count, or the total when none run.
fun agentBadge(agents: List<Agent>): Pair<Int, Boolean> {
    val running = agents.count { it.status == "running" }
    return if (running > 0) running to true else agents.size to false
}

fun agentDot(status: String) = when (status) {
    "running" -> DotState.Running
    "done" -> DotState.Ok
    "failed" -> DotState.Bad
    else -> DotState.Faint
}
