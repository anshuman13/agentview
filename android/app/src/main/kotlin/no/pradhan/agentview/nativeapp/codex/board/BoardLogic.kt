package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters
import kotlin.math.roundToLong

// shared/board/board.ts: the planning board's rules. Cases in shared/fixtures/board-*.json run in BoardCasesTest.

enum class Column(val key: String, val label: String, val icon: String) {
    Ideas("ideas", "Ideas", "issue-draft"),
    Planned("planned", "Planned", "circle-large-outline"),
    Building("building", "Building", "color-mode"),
    Check("check", "Check", "pass"),
    Done("done", "Done", "pass-filled"),
    Dropped("dropped", "Dropped", "circle-slash");

    companion object {
        fun of(board: String?): Column = entries.firstOrNull { it.key == board } ?: Ideas
    }
}

const val CARD = "card"
const val VIEW_ID = "board-view"

private const val KILO = 1e3
private const val MEGA = 1e6
private const val TENTHS = 10
private const val KILO_CUT = 1000
private const val MEGA_CUT = 999_500

private val TOKENS = Regex("""^(\d+(?:\.\d+)?)\s*([kKmM]?)$""")

sealed interface Parsed {
    data class Value(val n: Long?) : Parsed
    data object Invalid : Parsed
}

// "400k", "2M", "1.5m", "900"; blank is no value.
fun parseTokens(text: String): Parsed {
    val t = text.trim()
    val m = TOKENS.matchEntire(t)
    return when {
        t.isEmpty() -> Parsed.Value(null)
        m == null -> Parsed.Invalid
        else -> {
            val scale = when (m.groupValues[2].lowercase()) {
                "k" -> KILO
                "m" -> MEGA
                else -> 1.0
            }
            Parsed.Value((m.groupValues[1].toDouble() * scale).roundToLong())
        }
    }
}

private fun short(n: Double): String {
    if (n >= TENTHS) return n.roundToLong().toString()
    val r = (n * TENTHS).roundToLong()
    return if (r % TENTHS == 0L) (r / TENTHS).toString() else "${r / TENTHS}.${r % TENTHS}"
}

// 900, 1.5k, 320k, 2M, 1.5M.
fun formatTokens(n: Long): String = when {
    n < KILO_CUT -> n.toString()
    n < MEGA_CUT -> "${short(n / KILO)}k"
    else -> "${short(n / MEGA)}M"
}

data class Chip(val text: String, val over: Boolean)

fun tokenChip(used: Long?, est: Long?): Chip? {
    if ((used ?: 0) == 0L && (est ?: 0) == 0L) return null
    val u = formatTokens(used ?: 0)
    return if (est != null && est > 0) Chip("$u / ${formatTokens(est)}", (used ?: 0) > est) else Chip(u, false)
}

fun wip(count: Int, limit: Int?): Chip? =
    if (limit != null && limit > 0) Chip("$count of $limit", count > limit) else null

enum class Order(val key: String, val label: String) {
    Manual("manual", "Manual"),
    Priority("priority", "Priority"),
    Newest("newest", "Newest"),
}

enum class Period(val key: String, val label: String) {
    Week("week", "This week"),
    Month("month", "This month"),
    All("all", "All"),
}

enum class Layout(val key: String, val label: String) {
    Board("board", "Board"),
    List("list", "List"),
}

enum class Rows(val key: String, val label: String) {
    None("none", "None"),
    Repo("repo", "Repo"),
}

enum class Field(val key: String, val label: String) {
    Repo("repo", "Repo"),
    Priority("priority", "Priority"),
    Spec("spec", "Spec progress"),
    Tokens("tokens", "Tokens"),
    Pr("pr", "Pull request"),
    Tags("tags", "Tags"),
    Created("created", "Created"),
}

private const val BUILDING_LIMIT = 2
private const val CHECK_LIMIT = 5

data class BoardView(
    val layout: Layout = Layout.Board,
    val rows: Rows = Rows.None,
    val order: Order = Order.Manual,
    val period: Period = Period.Week,
    val fields: List<Field> = listOf(Field.Repo, Field.Spec, Field.Tokens, Field.Pr),
    val hidden: List<Column> = listOf(Column.Dropped),
    val limits: Map<Column, Int> = mapOf(Column.Building to BUILDING_LIMIT, Column.Check to CHECK_LIMIT),
    val repo: String? = null,
)

private fun JsonObject.key(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull

private fun keys(o: JsonObject, k: String): List<String>? =
    (o[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }

private fun readLimits(raw: JsonObject?, or: Map<Column, Int>): Map<Column, Int> {
    if (raw == null) return or
    return Column.entries.mapNotNull { c ->
        val n = (raw[c.key] as? JsonPrimitive)?.doubleOrNull
        if (n != null && n > 0 && n == Math.floor(n)) c to n.toInt() else null
    }.toMap()
}

// The saved view (JSON in the board-view brief row) over the defaults; anything unreadable is the default.
fun readView(text: String?): BoardView {
    val d = BoardView()
    val o = runCatching { Json.parseToJsonElement(text ?: "{}").jsonObject }.getOrNull() ?: return d
    val limits = readLimits(o["limits"] as? JsonObject, d.limits)
    return BoardView(
        layout = Layout.entries.firstOrNull { it.key == o.key("layout") } ?: d.layout,
        rows = Rows.entries.firstOrNull { it.key == o.key("rows") } ?: d.rows,
        order = Order.entries.firstOrNull { it.key == o.key("order") } ?: d.order,
        period = Period.entries.firstOrNull { it.key == o.key("period") } ?: d.period,
        fields = keys(o, "fields")?.let { f -> Field.entries.filter { it.key in f } } ?: d.fields,
        hidden = keys(o, "hidden")?.let { h -> Column.entries.filter { it.key in h } } ?: d.hidden,
        limits = limits,
        repo = o.key("repo")?.takeIf { it.isNotEmpty() },
    )
}

fun viewJson(v: BoardView): String = buildString {
    append("{\"layout\":\"${v.layout.key}\",\"rows\":\"${v.rows.key}\",\"order\":\"${v.order.key}\",")
    append("\"period\":\"${v.period.key}\",\"fields\":[${v.fields.joinToString(",") { "\"${it.key}\"" }}],")
    append("\"hidden\":[${v.hidden.joinToString(",") { "\"${it.key}\"" }}],")
    append("\"limits\":{${v.limits.entries.joinToString(",") { "\"${it.key.key}\":${it.value}" }}},")
    append("\"repo\":${v.repo?.let { JsonPrimitive(it).toString() } ?: "null"}}")
}

// What a card needs for ordering and filtering: made is its creation time, entered when it came into its column.
data class BoardCard(
    val id: String,
    val board: String? = null,
    val order: Double? = null,
    val priority: Int? = null,
    val repo: String? = null,
    val made: Long = 0,
    val entered: Long = 0,
    val updated: Long = 0,
)

private val manualOrder = compareBy<BoardCard>({ it.order ?: 0.0 }, { it.made })

fun sortCards(cards: List<BoardCard>, order: Order): List<BoardCard> = when (order) {
    Order.Manual -> cards.sortedWith(manualOrder)
    Order.Priority -> cards.sortedWith(compareByDescending<BoardCard> { it.priority ?: 0 }.then(manualOrder))
    Order.Newest -> cards.sortedByDescending { it.made }
}

// The board_order a card takes when dropped at index among a column's other cards (in the view's order).
fun dropOrder(others: List<BoardCard>, index: Int, order: Order, moving: BoardCard, to: Column): Double {
    val manual = sortCards(others, Order.Manual).map { it.order ?: 0.0 }
    val last = manual.lastOrNull() ?: 0.0
    val at = index.coerceIn(0, manual.size)
    val kept = moving.order?.takeIf { Column.of(moving.board) == to }
    return when {
        order != Order.Manual -> kept ?: (last + 1)
        manual.isEmpty() -> 0.0
        at == 0 -> manual[0] - 1
        at == manual.size -> last + 1
        else -> (manual[at - 1] + manual[at]) / 2
    }
}

fun periodStart(period: Period, now: Long, zone: ZoneId = ZoneId.systemDefault()): Long {
    val day = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val start = when (period) {
        Period.All -> return 0
        Period.Month -> day.withDayOfMonth(1)
        Period.Week -> day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
    }
    return start.atStartOfDay(zone).toInstant().toEpochMilli()
}

data class Shown(val columns: Map<Column, List<BoardCard>>, val hidden: Int)

fun viewCards(cards: List<BoardCard>, order: Order, repo: String?, since: Long): Shown {
    val columns = Column.entries.associateWith { mutableListOf<BoardCard>() }
    var hidden = 0
    for (c in cards) {
        val col = Column.of(c.board)
        val otherRepo = repo != null && c.repo != repo
        if (otherRepo || (col == Column.Done && c.entered < since)) {
            hidden++
        } else {
            columns.getValue(col).add(c)
        }
    }
    return Shown(columns.mapValues { sortCards(it.value, order) }, hidden)
}

fun lanes(cards: List<BoardCard>): List<String?> {
    val newest = mutableMapOf<String, Long>()
    var none = false
    for (c in cards) {
        val r = c.repo
        if (r.isNullOrEmpty()) none = true else newest[r] = maxOf(newest[r] ?: 0, c.updated)
    }
    val repos = newest.entries
        .sortedWith(compareByDescending<Map.Entry<String, Long>> { it.value }.thenBy { it.key })
        .map { it.key }
    return if (none) repos + listOf(null) else repos
}

fun cardChats(chats: String?): List<String> = chats.orEmpty().split(Regex("\\s+")).filter { it.isNotEmpty() }

fun repoName(repo: String): String = repo.trimEnd('/').substringAfterLast('/').ifEmpty { repo }

fun hiddenText(n: Int) = "$n ${if (n == 1) "card" else "cards"} hidden"

fun movedText(col: Column, count: Int, limit: Int?) =
    "Moved to ${col.label}${if (limit != null) ", $count of $limit" else ""}"
