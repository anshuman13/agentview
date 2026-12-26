package no.pradhan.agentview.nativeapp.chat.transcript

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.chat.build.BUILD_TOOL
import no.pradhan.agentview.nativeapp.chat.buildpage.isBuildLine
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.replaceTarget
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.isSketchPath

// A turn's work: one fold above its last reply, or in the chat's last turn one fold per run of steps between its texts.
data class Work(
    val tools: Int,
    val files: Int,
    val agents: Int,
    val failed: Int,
    val ms: Long,
    val cost: Double,
    val add: Int = 0,
    val del: Int = 0
)

data class StatusStep(val id: String, val title: String, val done: Boolean)

private class Tasks(
    val done: MutableList<StatusStep> = mutableListOf(),
    var next: List<StatusStep> = emptyList(),
    var now: String = ""
) {
    fun list() = done + next.filter { n -> done.none { it.title == n.title } }
}

// The prompts that start a turn. A message sent while the agent works (midTurn) joins the
// running turn, so its task list, time and cost stay one.
fun turnStarts(events: List<ChatEvent>): Set<String> =
    events.filter { it.kind == "user" && !it.midTurn }.mapTo(HashSet()) { it.id }

// The finished tasks (a repeated title keeps its first place), then the latest call's next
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

private const val FINISHED = 4

// What the last turn finished, in words, for under its reply: the last four at most. The desktop's `finished` runs the
// same cases (`shared/fixtures/finished.json`).
fun finishedOf(events: List<ChatEvent>): List<String> {
    val turn = events.drop(maxOf(0, lastTurnAt(events)))
    val tasks = stepsByTurn(turn, emptySet())[""] ?: return emptyList()
    return tasks.done.map { it.title.removeSuffix(".") }.distinct().takeLast(FINISHED)
}

// Each prompt's latest thinking line.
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
        val words = stepWords(timelineInput(hidden, false))
    }
}

data class Claim(val id: String, val text: String, val where: String)

private val CARD_TOOLS = setOf(ALARM_TOOL, BUILD_TOOL, OPEN_TOOL, LOOK_TOOL)

// A turn's reply: its last text, unless a step the timeline shows comes after it while the turn works on.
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

// The claims a turn read, the `- [id] (...) text` lines of its wiki_search and wiki_page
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

// The claims a turn proposed, its successful wiki_propose steps whose result starts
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

// A file Claude keeps memory in for a folder, <account>/projects/<slug>/memory/<name>.md.
val MEMORY_FILE = Regex("/projects/[^/]+/memory/[^/]+\\.md$")
fun isMemoryIndex(path: String) = path.endsWith("/MEMORY.md")

// The memory files a turn wrote, its successful Write, Edit or MultiEdit steps on one,
// each path once, MEMORY.md only when it is the only one.
fun rememberedOf(items: List<Item>): List<String> {
    val paths = items.filterIsInstance<Item.File>().filter {
        it.error == null && !it.pending && MEMORY_FILE.containsMatchIn(it.path)
    }.map { it.path }.distinct()
    return paths.filterNot(::isMemoryIndex).ifEmpty { paths }
}

// What the hub mirror says of a proposed claim.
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

// What became of a claim a turn read. Gone (not in the mirror or deleted), Retired,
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
        tools,
        paths.size,
        agents,
        failed,
        if (span.end > span.at) span.end - span.at else 0L,
        span.cost,
        add,
        del
    )
}

fun foldTurns(
    items: List<Item>,
    events: List<ChatEvent>
): List<FoldRow> = foldGroups(items, events, docCardIds(items), true)

private fun <T> samePrefix(a: List<T>, b: List<T>, n: Int) = a.size >= n && b.size >= n && (0 until n).all {
    a[it] === b[it]
}

// A prompt sent mid-turn joins its turn, so the refold starts at the prompt that opened it.
private fun lastTurnAt(events: List<ChatEvent>) = events.indexOfLast { it.kind == "user" && !it.midTurn }

// foldTurns that refolds only the last turn when the turns before it are the same
// objects as in the previous fold, and keeps their rows.
fun foldTurns(
    items: List<Item>,
    events: List<ChatEvent>,
    prevItems: List<Item>,
    prevEvents: List<ChatEvent>,
    prevFolds: List<FoldRow>
): List<FoldRow> {
    val cut = lastTurnAt(events)
    if (cut != lastTurnAt(prevEvents)) return foldTurns(items, events)
    val itemCut = if (cut < 0) -1 else items.indexOfFirst { it.id == events[cut].id }
    val prevAt = if (itemCut < 0) -1 else prevItems.indexOfFirst { it.id == events[cut].id }
    val same = samePrefix(prevEvents, events, cut) && samePrefix(prevItems, items, itemCut)
    if (itemCut < 0 || prevAt != itemCut || !same) return foldTurns(items, events)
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
        val key = group.first().id.takeIf { it in starts }.orEmpty()
        val last = endsChat && g == groups.lastIndex
        val reply = replyAt(group)
        val shown = { i: Int, item: Item ->
            item.id in prompts || i == reply || (last && item is Item.Assistant) || isCard(item, cards)
        }
        val rows = if (last) runRows(group, key, shown) else turnRows(group, key, reply, shown)
        val tasks = steps[key]
        val thought = if (last) thoughts[key].orEmpty() else ""
        val at = rows.indexOfLast { it is FoldRow.Fold }.takeIf { it >= 0 }
            ?: if (tasks == null && thought.isEmpty()) {
                null
            } else {
                val end = rows.indexOfLast { it is FoldRow.Row && it.it is Item.Assistant }
                val pos = if (end < 0) rows.size else end
                rows.add(pos, emptyFold(key.ifEmpty { group.first().id }, last))
                pos
            }
        if (at != null) {
            val hidden = rows.flatMap { (it as? FoldRow.Fold)?.hidden.orEmpty() }
            val whole = span[key] ?: span.getValue("")
            // The turn's time, tasks and claims sit on its last fold.
            for (i in 0..at) {
                val fold = rows[i] as? FoldRow.Fold ?: continue
                rows[i] = if (i < at) {
                    fold.copy(work = workOf(fold.hidden, Span(0L)))
                } else {
                    fold.copy(
                        work = workOf(fold.hidden, whole),
                        steps = tasks?.list().orEmpty(),
                        now = tasks?.now.orEmpty(),
                        thought = thought,
                        claims = claimsOf(hidden),
                        proposed = proposedOf(hidden),
                        remembered = rememberedOf(hidden)
                    )
                }
            }
        }
        out += rows
    }
    return out
}

private val NO_WORK = Work(0, 0, 0, 0, 0L, 0.0)

private fun emptyFold(id: String, last: Boolean, hidden: List<Item> = emptyList()) =
    FoldRow.Fold(id, hidden, NO_WORK, last)

// The items that show as their own row in every turn.
private fun isCard(item: Item, cards: Set<String>) = item is Item.Blocked || item is Item.Review ||
    item is Item.Stopped ||
    (item is Item.System && (item.error || item.starts || isBuildLine(item.id))) ||
    (item is Item.File && item.error == null && (isSketchPath(item.path) || item.id in cards)) ||
    (item is Item.Step && isCardStep(item))

// It has a card of its own, you denied it, or it holds your answers.
private fun isCardStep(it: Item.Step) = it.use.name in CARD_TOOLS ||
    deniedWords(it.use, it.result, "") != null || answersOf(it.use, it.result).isNotEmpty()

// An older turn: its prompt and cards, one fold with the rest, its reply.
private fun turnRows(
    group: List<Item>,
    key: String,
    reply: Int,
    shown: (Int, Item) -> Boolean
): MutableList<FoldRow> {
    val hidden = group.filterIndexed { i, item -> !shown(i, item) }
    val rows = group.filterIndexed(shown).mapTo(mutableListOf<FoldRow>()) { FoldRow.Row(it) }
    if (hidden.isEmpty()) return rows
    // Without a reply the steps still stand before the line that says you stopped it.
    val end = if (reply < 0) group.lastOrNull { it is Item.Stopped } else group[reply]
    val at = if (end == null) rows.size else rows.indexOfFirst { it is FoldRow.Row && it.it === end }
    rows.add(at, emptyFold(key.ifEmpty { group.first().id }, false, hidden))
    return rows
}

// The chat's last turn in the order it ran, each run of steps between two rows as one fold. The first fold carries the
// turn's id, as the turn's only fold does once a newer prompt comes.
private fun runRows(group: List<Item>, key: String, shown: (Int, Item) -> Boolean): MutableList<FoldRow> {
    val rows = mutableListOf<FoldRow>()
    var run = mutableListOf<Item>()
    var first = true
    fun close() {
        if (run.isEmpty()) return
        rows += emptyFold(if (first) key.ifEmpty { group.first().id } else run.first().id, true, run)
        first = false
        run = mutableListOf()
    }
    group.forEachIndexed { i, item ->
        if (shown(i, item)) {
            close()
            rows += FoldRow.Row(item)
        } else {
            run += item
        }
    }
    close()
    return rows
}

sealed interface SheetRow {
    val key: String

    data class Say(val it: Item.Assistant) : SheetRow {
        override val key get() = it.id
    }

    data class Steps(val row: TimelineRow, val items: List<Item>) : SheetRow {
        override val key get() = row.ids.first()
    }
}

// A fold's steps and Claude's texts between them, in the order they came.
fun sheetRows(hidden: List<Item>, live: Boolean): List<SheetRow> {
    val byId = hidden.associateBy { it.id }
    val out = mutableListOf<SheetRow>()
    var run = mutableListOf<Item>()
    fun close() {
        timelineRows(timelineInput(run, live)).mapTo(out) { r -> SheetRow.Steps(r, r.ids.mapNotNull { byId[it] }) }
        run = mutableListOf()
    }
    for (it in hidden) {
        if (it is Item.Assistant) {
            close()
            out += SheetRow.Say(it)
        } else {
            run += it
        }
    }
    close()
    return out
}

// The fold a tapped line stands for. A newer prompt joins the last turn's folds into one, so a fold that is gone is
// found by the step it started with.
fun foldOf(folds: List<FoldRow>, id: String): FoldRow.Fold? {
    val all = folds.filterIsInstance<FoldRow.Fold>()
    return all.firstOrNull { it.id == id } ?: all.firstOrNull { f -> f.hidden.any { it.id == id } }
}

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

// The turn row menu's lists, each left out at zero.
fun claimItems(fold: FoldRow.Fold) = listOfNotNull(
    fold.claims.takeIf { it.isNotEmpty() }?.let { "used" to "Used ${plural(it.size, "claim")}" },
    fold.proposed.takeIf { it.isNotEmpty() }?.let { "proposed" to "Proposed ${plural(it.size, "claim")}" },
    fold.remembered.takeIf { it.isNotEmpty() }?.let {
        "remembered" to "Remembered ${plural(it.size, "memory", "memories")}"
    },
)
