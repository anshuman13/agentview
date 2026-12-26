package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.col
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.same.countWord
import no.pradhan.agentview.nativeapp.codex.tasks.longDate
import no.pradhan.agentview.nativeapp.codex.wiki.Change
import no.pradhan.agentview.nativeapp.codex.wiki.RETIRE_AFTER
import no.pradhan.agentview.nativeapp.codex.wiki.USED_WITHIN
import no.pradhan.agentview.nativeapp.codex.wiki.approveChanges
import no.pradhan.agentview.nativeapp.codex.wiki.chatOf
import no.pradhan.agentview.nativeapp.codex.wiki.currentClaims
import no.pradhan.agentview.nativeapp.codex.wiki.keyWords
import no.pradhan.agentview.nativeapp.codex.wiki.memoryClaim
import no.pradhan.agentview.nativeapp.codex.wiki.pageProposals
import no.pradhan.agentview.nativeapp.codex.wiki.pastAge
import no.pradhan.agentview.nativeapp.codex.wiki.replacedClaim
import no.pradhan.agentview.nativeapp.codex.wiki.sourcesOf
import no.pradhan.agentview.nativeapp.net.protocolJson

// The one question the Memory page has: a suggestion, two memories that disagree, or one that may be out of date with
// the reason to ask. The desktop has the same rules in ask.rs, and both are checked by
// shared/fixtures/memory-ask.json and memory-from.json.

// How much of the longer one's words two memories share before they can disagree.
private const val ALIKE = 0.75
private const val WORDS_MIN = 2
private const val WEEK = 6L

private val NUMBER = Regex("""\d+(?:[.:]\d+)*""")
private val NOT = Regex("""\b(?:never|not|no|without|avoid|don['’]?t|doesn['’]?t)\b""", RegexOption.IGNORE_CASE)

// Doubt in shared/wiki/doubt.ts: what a chat found, when you answered, and the memories this one may stand beside.
internal data class Doubt(
    val at: Long? = null,
    val found: String? = null,
    val settled: Long? = null,
    val beside: List<String> = emptyList(),
    // The words before you changed them, and when you did.
    val before: Before? = null
) {
    data class Before(val at: Long, val text: String)

    fun json(): String = buildJsonObject {
        at?.let { put("at", it) }
        found?.let { put("found", it) }
        settled?.let { put("settled", it) }
        if (beside.isNotEmpty()) putJsonArray("beside") { beside.forEach { add(JsonPrimitive(it)) } }
        before?.let {
            putJsonObject("before") {
                put("at", it.at)
                put("text", it.text)
            }
        }
    }.toString()

    // Answered now, so the reason to ask is gone.
    fun settle(now: Long) = Doubt(settled = now, beside = beside, before = before)
}

internal fun doubtOf(f: Row): Doubt = runCatching {
    val o = protocolJson.parseToJsonElement(f.str("doubt") ?: return Doubt()) as JsonObject
    fun prim(k: String) = o[k] as? JsonPrimitive
    fun before(b: JsonObject): Doubt.Before? {
        val text = (b["text"] as? JsonPrimitive)?.contentOrNull ?: return null
        return Doubt.Before((b["at"] as? JsonPrimitive)?.longOrNull ?: 0L, text)
    }
    Doubt(
        prim("at")?.longOrNull,
        prim("found")?.contentOrNull,
        prim("settled")?.longOrNull,
        (o["beside"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
        (o["before"] as? JsonObject)?.let(::before)
    )
}.getOrDefault(Doubt())

internal sealed interface MemoryAsk {
    // Which question it is, for what follows another one on the page.
    val id: String

    // Nothing was ever remembered.
    data object First : MemoryAsk {
        override val id = "first"
    }

    data object Nothing : MemoryAsk {
        override val id = "nothing"
    }

    data class Suggested(val fact: Row, val old: Row?) : MemoryAsk {
        override val id get() = "suggested:${fact.key}"
    }

    // The newer one first.
    data class Disagree(val new: Row, val old: Row) : MemoryAsk {
        override val id get() = "disagree:${new.key}:${old.key}"
    }

    data class Old(val fact: Row, val why: String) : MemoryAsk {
        override val id get() = "old:${fact.key}"
    }
}

private fun at(f: Row) = f.long("at") ?: 0L

// The memory with first as its key is asked about before the other suggestions.
internal fun memoryAsk(facts: List<Row>, first: String?, now: Long): MemoryAsk {
    val waiting = pageProposals(facts, null)
    val ours = facts.filter { it.str("page_id").isNullOrEmpty() }
    val current = currentClaims(facts)
    val told = liveRows(ours).filter { current(it) && it.str("contested").isNullOrEmpty() }
    val any = ours.any { !it.deleted && it.str("state") != "rejected" }
    return (waiting.firstOrNull { it.key == first } ?: waiting.firstOrNull())
        ?.let { MemoryAsk.Suggested(it, replacedClaim(it, facts)) }
        ?: clash(told)
        ?: outOfDate(ours, told, now)
        ?: if (any) MemoryAsk.Nothing else MemoryAsk.First
}

private class Said(text: String) {
    val words = keyWords(NOT.replace(text, " ")).filter { w -> w.any(Char::isLetter) }.toSet()
    val numbers = NUMBER.findAll(text).map { it.value }.toSet()
    val not = NOT.containsMatchIn(text)

    // About the same thing, with other numbers or with a "never" in one of them.
    fun disagrees(o: Said): Boolean {
        val shared = words.count { it in o.words }
        val alike = minOf(words.size, o.words.size) >= WORDS_MIN &&
            shared.toDouble() / maxOf(words.size, o.words.size) >= ALIKE
        val other = numbers.isNotEmpty() && o.numbers.isNotEmpty() && numbers != o.numbers
        return alike && (other || not != o.not)
    }
}

// The two that disagree, with the newest one first.
private fun clash(told: List<Row>): MemoryAsk.Disagree? {
    val all = told.sortedByDescending(::at).map { Triple(it, Said(it.str("text").orEmpty()), doubtOf(it).beside) }
    all.forEachIndexed { i, (a, said, beside) ->
        val other = all.drop(i + 1).firstOrNull { (b, otherSaid, kept) ->
            a.profile == b.profile && b.id !in beside && a.id !in kept && said.disagrees(otherSaid)
        }
        if (other != null) return MemoryAsk.Disagree(a, other.first)
    }
    return null
}

private fun dayOf(t: Long, now: Long): String = when (-daysFrom(t, now)) {
    0L -> "today"
    1L -> "yesterday"
    in 2..WEEK -> dayIn(t, now, "EEEE").substringBefore(' ')
    else -> longDate(t, now)
}

internal fun onDay(t: Long, now: Long) = dayOf(t, now).let { if (-daysFrom(t, now) < 2) it else "on $it" }

// The memory that may not be true any more and why. You are asked about one a day at most, and not about one you
// answered in the last 90 days.
private fun outOfDate(ours: List<Row>, told: List<Row>, now: Long): MemoryAsk.Old? {
    val today = dayStart(now)
    val asked = ours.any { f -> (doubtOf(f).settled ?: 0L) >= today }
    return if (asked) null else found(told, now) ?: leftOut(told, now)
}

// One that a chat found something newer against, the oldest finding first.
private fun found(told: List<Row>, now: Long): MemoryAsk.Old? =
    told.map { it to doubtOf(it) }.filter { (_, d) -> d.at != null && !d.found.isNullOrEmpty() }
        .minByOrNull { (_, d) -> d.at ?: 0L }
        ?.let { (f, d) -> MemoryAsk.Old(f, "A chat wrote ${onDay(d.at ?: now, now)} that ${d.found}.") }

// One that new chats are not told any more. While no chat is told anything, that says nothing.
private fun leftOut(told: List<Row>, now: Long): MemoryAsk.Old? {
    val used = told.filter { f -> (f.long("used_at") ?: 0L).let { it > 0 && now - it <= USED_WITHIN } }
        .map { it.profile }.toSet()
    fun settled(f: Row) = doubtOf(f).settled.let { it != null && now - it <= RETIRE_AFTER }
    val f = told.filter { it.profile in used && pastAge(it, now) && !settled(it) }.minByOrNull(::at) ?: return null
    val last = f.long("used_at") ?: 0L
    val since = "No chat was told this since ${longDate(last, now)}."
    return MemoryAsk.Old(f, if (last == 0L) "New chats are not told this any more." else since)
}

// Where a memory came from: the line, the sentence it was made of, and the id of its chat.
internal class MemoryFrom(val head: String, val words: String?, val chat: String?)

internal fun memoryFrom(f: Row, now: Long): MemoryFrom {
    val before = doubtOf(f).before ?: return madeFrom(f, now)
    return MemoryFrom("You changed it ${onDay(before.at, now)}", "Before: ${before.text}", null)
}

private fun madeFrom(f: Row, now: Long): MemoryFrom {
    // Still true gives a memory a new date, so the day it was made is asked first.
    val made = f.times["added_by"]?.takeIf { it > 0 } ?: at(f)
    val day = if (made > 0) ", ${dayOf(made, now)}" else ""
    val why = f.str("why")?.ifEmpty { null }
    val chat = chatOf(f)
    val label = sourcesOf(f).firstOrNull { it.label.isNotBlank() && (chat == null || it.kind == "chat") }?.label
    if (chat != null) {
        val who = if (isOwn(f)) "You wrote in" else "Claude suggested this in"
        return MemoryFrom("$who ${label ?: "a chat"}$day", why, chat)
    }
    val yours = "Written by you".takeIf { f.str("added_by") == "you" }
    return MemoryFrom("From ${label ?: "Memory"}$day", why ?: yours, null)
}

// Whether the sentence it came from is yours.
private fun isOwn(f: Row): Boolean = savedAtOnce(f) || runCatching {
    val first = (protocolJson.parseToJsonElement(f.str("sources") ?: "[]") as JsonArray).first() as JsonObject
    (first["own"] as? JsonPrimitive)?.booleanOrNull == true
}.getOrDefault(false)

// "Two more wait in Memory", for the chat that asks about one of them.
internal fun moreWait(n: Int): String? =
    if (n == 0) null else "${countWord(n)} more ${if (n == 1) "waits" else "wait"} in Memory"

// An edit whose Undo writes back what the row had.
private fun changed(f: Row, vararg patch: Pair<String, Any?>) =
    Change(f, mapOf(*patch), patch.associate { (k, _) -> k to f.col(k) })

internal fun stillTrue(f: Row, now: Long) = changed(f, "at" to now, "doubt" to doubtOf(f).settle(now).json())

internal fun retiredNow(f: Row, now: Long) =
    changed(f, "state" to "retired", "doubt" to doubtOf(f).settle(now).json())

// It counts as new, so that the hub does not retire it again for its age.
internal fun restoredNow(f: Row, now: Long) = changed(f, "state" to null, "at" to now)

internal fun corrected(f: Row, words: String, now: Long): Change {
    val doubt = doubtOf(f).settle(now).copy(before = Doubt.Before(now, f.str("text").orEmpty()))
    val next = changed(f, "text" to words, "at" to now, "doubt" to doubt.json())
    if (f.str("contested").isNullOrEmpty()) return next
    // What was contested is the words before.
    return Change(f, next.patch + ("contested" to null), next.undo + ("contested" to f.col("contested")))
}

// A suggestion with the words you gave it.
internal fun approvedAs(f: Row, words: String, facts: List<Row>, now: Long): List<Change> {
    val all = approveChanges(f, emptyList(), facts, at = now)
    if (words == f.str("text")) return all
    val own = all.first()
    return listOf(Change(f, own.patch + ("text" to words), own.undo + ("text" to f.str("text")))) + all.drop(1)
}

private fun pinnedAt(f: Row) = f.long("pinned") ?: 0L

// One of the two that disagree stays, and it is pinned when the other one was.
internal fun keepOne(kept: Row, other: Row, now: Long): List<Change> = listOfNotNull(
    changed(other, "superseded_by" to kept.id),
    if (pinnedAt(other) > 0 && pinnedAt(kept) == 0L) changed(kept, "pinned" to now) else null
)

internal fun keepBoth(new: Row, old: Row): Change {
    val doubt = doubtOf(new)
    return changed(new, "doubt" to doubt.copy(beside = doubt.beside + old.id).json())
}

// A memory you wrote, in place of old: none, the one it restates, or the two that disagreed.
internal fun written(words: String, profile: String, old: List<Row>, now: Long): List<Change> {
    val fact = memoryClaim(words, profile, now) ?: return emptyList()
    val patch = listOfNotNull(
        "state" to "live",
        old.firstOrNull()?.let { "replaces" to it.id },
        if (old.any { pinnedAt(it) > 0 }) "pinned" to now else null
    ).toMap()
    return old.map { changed(it, "superseded_by" to fact.id) } + Change(fact, patch, mapOf("deleted" to true))
}
