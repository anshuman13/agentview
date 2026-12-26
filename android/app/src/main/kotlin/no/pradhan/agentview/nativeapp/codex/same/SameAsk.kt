package no.pradhan.agentview.nativeapp.codex.same

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.overview.focusOf
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.codex.overview.shortPerson
import no.pradhan.agentview.nativeapp.net.protocolJson

// Requests that get one reply. The desktop has the same in hub/home/same.rs; both run shared/fixtures/same-ask.json.

// What the hub puts in same_ask. more: this one asks for something else too.
@Serializable
data class SameAsk(
    val key: String = "",
    val name: String = "",
    val ask: String = "",
    val reply: String = "",
    val more: Int = 0
)

// Kept on a request you left out, so the hub puts it together with no others.
const val ALONE = "{\"alone\":1}"

fun sameOf(r: Row): SameAsk? = r.sameAsk?.let {
    runCatching { protocolJson.decodeFromString(SameAsk.serializer(), it) }.getOrNull()
}?.takeIf { it.key.isNotEmpty() && it.reply.isNotBlank() }

data class Asker(val key: String, val who: String, val same: SameAsk?)

// send gets the reply, more is answered on its own right after it.
data class SameGroup(val same: SameAsk, val send: List<Asker>, val more: List<Asker>) {
    val key get() = sameKey(same.key)
    val people get() = namesLine((send + more).map { it.who }.distinct())
    val count get() = countWord((send + more).map { it.who }.distinct().size)
}

fun sameKey(key: String) = "same:$key"

fun sameGroups(rows: List<Asker>): List<SameGroup> = rows.filter { it.same != null }
    .groupBy { it.same?.key }.values.mapNotNull { all ->
        val (more, send) = all.partition { it.same?.more == 1 }
        val same = send.firstOrNull()?.same
        // A reply to one person is that person's own.
        if (same == null || send.distinctBy { it.who }.size < 2) null else SameGroup(same, send, more)
    }

private const val ALL_NAMES = 4
private const val FIRST_NAMES = 3

fun namesLine(names: List<String>): String = when {
    names.size < 2 -> names.joinToString()
    names.size <= ALL_NAMES -> "${names.dropLast(1).joinToString()} and ${names.last()}"
    else -> "${names.take(FIRST_NAMES).joinToString()} and others"
}

private val COUNTS =
    listOf("One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve")

fun countWord(n: Int) = COUNTS.getOrNull(n - 1) ?: "$n"

// The rows of a group, the first that came on top. One you put off on its own is not in it.
data class SameRows(val group: SameGroup, val send: List<Row>, val more: List<Row>) {
    val key get() = group.key
    val all get() = send + more
    val why get() = send.firstNotNullOfOrNull { focusOf(it)?.why }
    val by get() = send.mapNotNull { focusOf(it)?.by }.minOrNull()
    val at get() = send.maxOf { it.madeAt }
}

fun sameRows(items: List<Row>, now: Long): List<SameRows> {
    val here = { r: Row -> !r.deleted && isAsk(r) && (r.snoozedUntil ?: 0L) <= now }
    val asks = items.filter { it.sameAsk != null && here(it) }.sortedBy { it.madeAt }
    val byKey = asks.associateBy { it.key }
    return sameGroups(asks.map { Asker(it.key, shortPerson(it), sameOf(it)) }).map { g ->
        SameRows(g, g.send.mapNotNull { byKey[it.key] }, g.more.mapNotNull { byKey[it.key] })
    }
}
