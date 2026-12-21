package no.pradhan.agentview.nativeapp.chat.transcript

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.chat.build.BUILD_TOOL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.replaceTarget
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.isSketchPath

// Web chat/transcript/rows/workFold.ts: each turn's work folded into one row above its last reply.
data class Work(
    val tools: Int,
    val files: Int,
    val agents: Int,
    val failed: Int,
    val ms: Long,
    val cost: Double,
    val note: String = "",
    val add: Int = 0,
    val del: Int = 0
)

// What a fold without tool work holds: the one note's first line, else their count.
private fun noteOf(it: Item) = when (it) {
    is Item.System -> firstLine(it.text)
    is Item.Assistant -> firstLine(it.text)
    is Item.User -> firstLine(it.text)
    else -> ""
}

private fun notes(items: List<Item>) = (
    if (items.size == 1) {
        noteOf(
            items[0]
        )
    } else {
        ""
    }
    ).ifEmpty { if (items.isEmpty()) "" else plural(items.size, "note") }

data class StatusStep(val id: String, val title: String, val done: Boolean)

private class Tasks(
    val done: MutableList<StatusStep> = mutableListOf(),
    var next: List<StatusStep> = emptyList(),
    var now: String = ""
) {
    fun list() = done + next.filter { n -> done.none { it.title == n.title } }
}

// web workFold.ts turnStarts: the prompts that start a turn. A message sent while the agent works (midTurn) joins the
// running turn, so its task list, time and cost stay one.
fun turnStarts(events: List<ChatEvent>): Set<String> =
    events.filter { it.kind == "user" && !it.midTurn }.mapTo(HashSet()) { it.id }

// web workFold.ts stepsByTurn: the finished tasks (a repeated title keeps its first place), then the latest call's next
// list that is not done yet, and the latest status text.
private fun stepsByTurn(events: List<ChatEvent>, starts: Set<String>): Map<String, Tasks> {
    val out = HashMap<String, Tasks>()
    var key = ""
    for (e in events) {
        if (e.id in starts) key = e.id
        if (e.kind != "tool_use" || e.parent != null || !e.name.endsWith("__set_status")) continue
        val t = out.getOrPut(key) { Tasks() }
        val title = e.input.s("done").trim()
        if (title.isNotEmpty() && t.done.none { it.title == title }) t.done += StatusStep(e.id, title, true)
        (e.input["next"] as? JsonArray)?.let { arr ->
            t.next = arr.mapNotNull {
                (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.trim()?.ifEmpty {
                    null
                }
            }.mapIndexed { i, s -> StatusStep("${e.id}:$i", s, false) }
        }
        t.now = e.input.s("text").trim()
    }
    return out
}

// web workFold.ts thoughtsByTurn: each prompt's latest thinking line.
private fun thoughtsByTurn(events: List<ChatEvent>, starts: Set<String>): Map<String, String> {
    val out = HashMap<String, String>()
    var key = ""
    for (e in events) {
        if (e.id in starts) key = e.id
        if (e.kind == "thinking") out[key] = e.text
    }
    return out
}

sealed interface FoldRow {
    val key: String

    data class Row(val it: Item) : FoldRow {
        override val key get() = it.id
    }

    data class Fold(
        val id: String,
        val hidden: List<Item>,
        val work: Work,
        val last: Boolean,
        val steps: List<StatusStep> = emptyList(),
        val now: String = "",
        val thought: String = "",
        val claims: List<Claim> = emptyList(),
        val proposed: List<Proposal> = emptyList(),
        val remembered: List<String> = emptyList()
    ) : FoldRow {
        override val key get() = "work:$id"
    }
}

data class Claim(val id: String, val text: String, val where: String)

private val CARD_TOOLS = setOf(ALARM_TOOL, BUILD_TOOL, OPEN_TOOL)

// A turn's reply: its last text, unless a step the timeline shows comes after it while the turn works on. Web
// workFold.ts replyAt says the same.
private fun replyAt(group: List<Item>): Int {
    val at = group.indexOfLast { it is Item.Assistant }
    val later = group.drop(at + 1).any {
        it is Item.File || it is Item.Agent || (it is Item.Step && !isNoise(it.use.name) && it.use.name !in CARD_TOOLS)
    }
    return if (later) -1 else at
}
private val wikiRead = Regex("(^|__)wiki_(search|page)$")
private val claimLine = Regex("^- \\[([^\\]]+)\\] \\([^)]*\\) (.*)$")
private val claimWhere = Regex("^(.*) \\(on (.+)\\)$")

// web workFold.ts claimsOf: the claims a turn read, the `- [id] (...) text` lines of its wiki_search and wiki_page
// results, each id once. `- page [id]` lines do not match.
fun claimsOf(items: List<Item>): List<Claim> {
    val out = LinkedHashMap<String, Claim>()
    for (it in items) {
        if (it !is Item.Step || !wikiRead.containsMatchIn(it.use.name)) continue
        if (it.result == null || it.result.isError) continue
        for (line in it.result.text.lines()) {
            val m = claimLine.matchEntire(line) ?: continue
            val id = m.groupValues[1]
            if (id in out) continue
            val w = claimWhere.matchEntire(m.groupValues[2])
            out[id] = Claim(id, w?.groupValues?.get(1) ?: m.groupValues[2], w?.groupValues?.get(2) ?: "")
        }
    }
    return out.values.toList()
}

data class Proposal(val id: String, val text: String)

private val wikiPropose = Regex("(^|__)wiki_propose$")
private val proposedLine = Regex("^Proposed \\[([^\\]]+)\\]")

// web workFold.ts proposedOf: the claims a turn proposed, its successful wiki_propose steps whose result starts
// "Proposed [id]", with the step's text, each id once.
fun proposedOf(items: List<Item>): List<Proposal> {
    val out = LinkedHashMap<String, Proposal>()
    for (it in items) {
        if (it !is Item.Step || !wikiPropose.containsMatchIn(it.use.name)) continue
        if (it.result == null || it.result.isError) continue
        val id = proposedLine.find(it.result.text)?.groupValues?.get(1) ?: continue
        if (id !in out) out[id] = Proposal(id, it.use.input.s("text").trim())
    }
    return out.values.toList()
}

// web workFold.ts MEMORY_FILE: a file Claude keeps memory in for a folder, <account>/projects/<slug>/memory/<name>.md.
val MEMORY_FILE = Regex("/projects/[^/]+/memory/[^/]+\\.md$")
fun isMemoryIndex(path: String) = path.endsWith("/MEMORY.md")

// web workFold.ts rememberedOf: the memory files a turn wrote, its successful Write, Edit or MultiEdit steps on one,
// each path once, MEMORY.md only when it is the only one.
fun rememberedOf(items: List<Item>): List<String> {
    val paths = items.filterIsInstance<Item.File>().filter {
        it.error == null && !it.pending && MEMORY_FILE.containsMatchIn(it.path)
    }.map { it.path }.distinct()
    return paths.filterNot(::isMemoryIndex).ifEmpty { paths }
}

// web workFold.ts proposalState: what the hub mirror says of a proposed claim.
fun proposalState(
    fact: Row?
) = if (fact == null) {
    "Not synced yet"
} else if (fact.deleted) {
    "Deleted"
} else {
    when (fact.str("state")) {
        "proposed" -> "Waiting"
        "rejected" -> "Rejected"
        else -> "Approved"
    }
}

// web workFold.ts usedClaimState: what became of a claim a turn read. Gone (not in the mirror or deleted), Retired,
// Rejected, Replaced (a live claim took its place), Contested, else "".
fun usedClaimState(facts: List<Row>, id: String): String {
    val f = facts.firstOrNull { it.id == id }
    if (f == null || f.deleted) return "Gone"
    return when {
        f.str("state") == "retired" -> "Retired"
        f.str("state") == "rejected" -> "Rejected"
        replaceTarget(facts, id, f.profile)?.let { it.id != id } == true -> "Replaced"
        !f.str("contested").isNullOrEmpty() -> "Contested"
        else -> ""
    }
}

data class WorkTitle(val text: String, val failed: String, val detail: String)

private class Span(val at: Long) {
    var end = 0L
    var cost = 0.0
}

// Each prompt's time, the time of its last result and the cost of its results' tokens; rows before the first prompt
// belong to "".
private fun spans(events: List<ChatEvent>, starts: Set<String>): Map<String, Span> {
    val out = HashMap<String, Span>()
    var cur = Span(events.firstOrNull()?.at ?: 0L).also { out[""] = it }
    for (e in events) {
        if (e.id in starts) {
            cur = Span(e.at).also { out[e.id] = it }
        } else if (e.kind == "result") {
            cur.end = e.at
            cur.cost += resultCost(e)
        }
    }
    return out
}

private fun workOf(items: List<Item>, span: Span): Work {
    var tools = 0
    var agents = 0
    var failed = 0
    var add = 0
    var del = 0
    val paths = HashSet<String>()
    for (it in items) when (it) {
        is Item.Step -> {
            tools++
            if (it.result?.isError == true && !isDenied(it.result)) failed++
        }
        is Item.File -> {
            tools += it.uses.size
            add += it.add
            del += it.del
            if (it.error != null) { if (!it.denied) failed++ } else paths.add(it.path)
        }
        is Item.Agent -> {
            tools++
            agents++
            if (it.result?.isError == true && !isDenied(it.result)) failed++
        }
        else -> {}
    }
    return Work(
        tools, paths.size, agents, failed, if (span.end > span.at) span.end - span.at else 0L, span.cost,
        if (tools == 0) {
            notes(
                items
            )
        } else {
            ""
        },
        add, del
    )
}

// Splits the rows into turns, one per prompt, and moves the work of each into one fold placed above its last reply, or
// at its end while there is no reply.
fun foldTurns(
    items: List<Item>,
    events: List<ChatEvent>
): List<FoldRow> = foldGroups(items, events, docCardIds(items), true)

private fun <T> samePrefix(a: List<T>, b: List<T>, n: Int) = a.size >= n && b.size >= n && (0 until n).all {
    a[it] === b[it]
}

// web workFold.ts createFoldBuilder: foldTurns that refolds only the last turn when the turns before it are the same
// objects as in the previous fold, and keeps their rows.
fun foldTurns(
    items: List<Item>,
    events: List<ChatEvent>,
    prevItems: List<Item>,
    prevEvents: List<ChatEvent>,
    prevFolds: List<FoldRow>
): List<FoldRow> {
    val cut = events.indexOfLast { it.kind == "user" }
    val itemCut = if (cut < 0) -1 else items.indexOfFirst { it.id == events[cut].id }
    if (itemCut < 0 || prevEvents.indexOfLast {
            it.kind == "user"
        } != cut || prevItems.indexOfFirst { it.id == events[cut].id } != itemCut ||
        !samePrefix(prevEvents, events, cut) || !samePrefix(prevItems, items, itemCut)
    ) {
        return foldTurns(items, events)
    }
    val cards = docCardIds(items)
    val prevCards = docCardIds(prevItems)
    if ((0 until itemCut).any { (items[it].id in cards) != (items[it].id in prevCards) }) {
        return foldTurns(
            items,
            events
        )
    }
    val head = prevFolds.indexOfFirst { it is FoldRow.Row && it.it.id == events[cut].id }
    if (head < 0) return foldTurns(items, events)
    return prevFolds.subList(0, head) +
        foldGroups(items.subList(itemCut, items.size), events.subList(cut, events.size), cards, true)
}

// foldTurns over a run of whole turns; endsChat says whether the run's last turn is the chat's last.
private fun foldGroups(
    items: List<Item>,
    events: List<ChatEvent>,
    cards: Set<String>,
    endsChat: Boolean
): List<FoldRow> {
    val prompts = events.filter { it.kind == "user" }.mapTo(HashSet()) { it.id }
    val starts = turnStarts(events)
    val span = spans(events, starts)
    val steps = stepsByTurn(events, starts)
    val thoughts = thoughtsByTurn(events, starts)
    val groups = mutableListOf<MutableList<Item>>()
    for (it in items) {
        if (it.id in starts || groups.isEmpty()) groups.add(mutableListOf())
        groups.last() += it
    }
    val out = mutableListOf<FoldRow>()
    groups.forEachIndexed { g, group ->
        val first = group.first()
        val key = if (first.id in starts) first.id else ""
        val reply = replyAt(group)
        val hidden = mutableListOf<Item>()
        val rows = mutableListOf<FoldRow>()
        group.forEachIndexed { i, item ->
            val shown = item.id in prompts || i == reply || item is Item.Blocked || item is Item.Review ||
                (item is Item.System && item.error) ||
                (item is Item.File && item.error == null && (isSketchPath(item.path) || item.id in cards)) ||
                (item is Item.Step && item.use.name in CARD_TOOLS)
            if (!shown || item is Item.Agent) hidden += item
            if (shown) rows += FoldRow.Row(item)
        }
        val tasks = steps[key]
        val last = endsChat && g == groups.lastIndex
        val thought = if (last) thoughts[key].orEmpty() else ""
        if (hidden.isNotEmpty() || tasks != null || thought.isNotEmpty()) {
            val at = if (reply < 0) rows.size else rows.indexOfFirst { it is FoldRow.Row && it.it === group[reply] }
            rows.add(
                at,
                FoldRow.Fold(
                    key.ifEmpty { first.id }, hidden,
                    workOf(
                        hidden,
                        span[key] ?: span.getValue("")
                    ),
                    last, tasks?.list().orEmpty(), tasks?.now.orEmpty(), thought,
                    claimsOf(
                        hidden
                    ),
                    proposedOf(hidden), rememberedOf(hidden)
                )
            )
        }
        out += rows
    }
    return out
}

fun workTitle(work: Work, live: Boolean): WorkTitle {
    val failed = if (work.failed > 0) "${work.failed} failed" else ""
    if (work.tools == 0 && work.note.isNotEmpty()) return WorkTitle(work.note, failed, "")
    val text = listOfNotNull(
        plural(work.tools, "tool").takeIf { work.tools > 0 },
        plural(work.files, "file").takeIf { work.files > 0 },
    ).joinToString(" \u00B7 ")
    val detail = listOfNotNull(
        plural(work.agents, "agent").takeIf { work.agents > 0 },
        duration(work.ms).takeIf { !live && it.isNotEmpty() },
    ).joinToString(" \u00B7 ")
    return WorkTitle(text.ifEmpty { if (failed.isEmpty()) "Work" else "" }, failed, detail)
}

// web Transcript.tsx Tasks: a finished turn shows only the tasks it marked done, since the steps it never reached are
// no longer next.
fun shownSteps(fold: FoldRow.Fold, live: Boolean) = if (live) fold.steps else fold.steps.filter { it.done }

// "Tasks · 2 of 5" while some are open, else "5 tasks".
fun stepsLabel(steps: List<StatusStep>): String {
    val done = steps.count { it.done }
    return if (done < steps.size) "Tasks · $done of ${steps.size}" else plural(steps.size, "task")
}

// Whether a fold has nothing for the task lines to show.
fun taskLinesEmpty(fold: FoldRow.Fold, steps: List<StatusStep>, thinking: String) =
    fold.work.tools == 0 && steps.isEmpty() && thinking.isEmpty()

// A claim the turn read: its line with where it sits and what became of it, and the claim to open (the replacement when
// replaced, none when gone).
data class UsedClaim(val text: String, val open: Row?)
fun usedClaim(facts: List<Row>, c: Claim): UsedClaim {
    val state = usedClaimState(facts, c.id)
    val note = listOf(c.where, state).filter { it.isNotEmpty() }.joinToString(" · ")
    val fact = facts.firstOrNull {
        it.id == c.id
    }?.takeIf { state != "Gone" }?.let { if (state == "Replaced") replaceTarget(facts, c.id, it.profile) ?: it else it }
    return UsedClaim(if (note.isEmpty()) c.text else "${c.text} ($note)", fact)
}
fun proposalLine(facts: List<Row>, p: Proposal) = "${p.text} (${proposalState(facts.firstOrNull { it.id == p.id })})"

// web TaskLines.tsx claimItems: the turn row menu's lists, each left out at zero.
fun claimItems(fold: FoldRow.Fold) = listOfNotNull(
    fold.claims.takeIf { it.isNotEmpty() }?.let { "used" to "Used ${plural(it.size, "claim")}" },
    fold.proposed.takeIf { it.isNotEmpty() }?.let { "proposed" to "Proposed ${plural(it.size, "claim")}" },
    fold.remembered.takeIf { it.isNotEmpty() }?.let {
        "remembered" to "Remembered ${plural(it.size, "memory", "memories")}"
    },
)
