package no.pradhan.agentview.nativeapp.chat.transcript

import no.pradhan.agentview.nativeapp.ops.elapsed
import no.pradhan.agentview.nativeapp.ops.tokensText
import no.pradhan.agentview.nativeapp.ui.plural

// The chat's inline timeline: which of a turn's steps get a row, their dot, and the subagent lines.
// shared/chat/timeline.ts says the same; shared/fixtures/timeline-rows.json and agent-rows.json check both.

enum class StepState(val wire: String) {
    Running("running"), Done("done"), Failed("failed"), Blocked("blocked"), Stopped("stopped"),
}

// A step's dot: running until it has a result (stopped when the turn ended without one), amber when denied, red
// when it failed.
fun stepState(ended: Boolean, error: Boolean, denied: Boolean, stopped: Boolean, live: Boolean): StepState = when {
    !ended -> if (live) StepState.Running else StepState.Stopped
    stopped -> StepState.Stopped
    denied -> StepState.Blocked
    error -> StepState.Failed
    else -> StepState.Done
}

// Tools whose steps never get a row: ToolSearch lookups, set_status (the Tasks block) and TodoWrite (its own card).
fun isNoise(name: String) = name == "ToolSearch" || name == "TodoWrite" || name.endsWith("__set_status")

data class TimelineInput(val id: String, val name: String, val state: StepState, val agent: Boolean = false)

sealed interface TimelineRow {
    val ids: List<String>

    data class Step(override val ids: List<String>, val state: StepState) : TimelineRow
    data class Explored(override val ids: List<String>, val label: String) : TimelineRow
    data class Agents(override val ids: List<String>) : TimelineRow
}

// A turn's rows: noise dropped, runs of 3 or more good reads and searches as one Explored row, next-door agents as
// one group.
fun timelineRows(input: List<TimelineInput>): List<TimelineRow> {
    val rows = input.filterNot { isNoise(it.name) }
    val runs = exploreRunsOf(rows.map { (if (it.agent) null else it.name) to (it.state == StepState.Done) })
    val out = mutableListOf<TimelineRow>()
    var i = 0
    while (i < rows.size) {
        val run = runs.firstOrNull { it.first == i }
        if (run != null) {
            val part = rows.slice(run)
            out += TimelineRow.Explored(part.map { it.id }, "Explored ${exploreLabelOf(part.map { it.name })}")
            i = run.last + 1
            continue
        }
        val r = rows[i]
        val prev = out.lastOrNull()
        when {
            r.agent && prev is TimelineRow.Agents -> out[out.lastIndex] = TimelineRow.Agents(prev.ids + r.id)
            r.agent -> out += TimelineRow.Agents(listOf(r.id))
            else -> out += TimelineRow.Step(listOf(r.id), r.state)
        }
        i++
    }
    return out
}

data class AgentFacts(val type: String, val steps: Int, val tokens: Long?, val ms: Long)

// "Explore · 8 steps · 52k tokens · 1m 30s": tokens left out until known, a general-purpose agent called Agent.
fun agentMeta(a: AgentFacts): String = listOfNotNull(
    if (a.type.isNotEmpty() && a.type != "general-purpose") a.type else "Agent",
    plural(a.steps, "step"),
    a.tokens?.let { tokensText(it) },
    elapsed(a.ms),
).joinToString(" · ")

data class AgentGroup(val shown: Int, val more: String, val combined: String)

// A group of agents started together: how many rows show, the "+N more agents" row, and one combined line for two
// or more.
fun agentGroup(list: List<AgentFacts>, max: Int = 3): AgentGroup {
    val shown = minOf(list.size, max)
    val rest = list.size - shown
    val known = list.mapNotNull { it.tokens }
    val combined = if (list.size < 2) {
        ""
    } else {
        listOfNotNull(
            if (known.isNotEmpty()) tokensText(known.sum()) else null,
            plural(list.sumOf { it.steps }, "tool"),
            "${elapsed(list.sumOf { it.ms })} combined",
        ).joinToString(" · ")
    }
    return AgentGroup(shown, if (rest > 0) "+${plural(rest, "more agent")}" else "", combined)
}

data class AgentNames(val startedAt: Long, val description: String, val type: String)

// A running agent as the server's live list knows it: the earlier start wins, and an agent whose start event is not
// loaded (a stand-in) takes the live name and type.
fun withLive(own: AgentNames, known: Boolean, live: AgentNames?): AgentNames = if (live == null) {
    own
} else {
    AgentNames(
        minOf(own.startedAt, live.startedAt),
        if (known) own.description else live.description.ifEmpty { own.description },
        if (known) own.type else live.type.ifEmpty { own.type },
    )
}
