package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.math.roundToLong

// shared/board/board.ts: the planning board's rules. Cases in shared/fixtures/board-*.json run in BoardCasesTest.

// The stored values, in order. A new card lands in Unrefined.
enum class Column(val key: String, val label: String) {
    Unrefined("ideas", "Unrefined backlog"),
    Backlog("planned", "Backlog"),
    InProgress("building", "In progress"),
    Done("done", "Done");

    companion object {
        // Null for a card dropped before Delete replaced that column: the Board does not show it.
        fun of(board: String?): Column? = when (board) {
            "dropped" -> null
            "check" -> InProgress
            else -> entries.firstOrNull { it.key == board } ?: Unrefined
        }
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

// What a card needs for its place: made is its creation time, project its group_name.
data class BoardCard(
    val id: String,
    val board: String? = null,
    val order: Double? = null,
    val project: String? = null,
    val made: Long = 0,
)

fun projectOf(group: String?): String? = group?.trim()?.ifEmpty { null }

// A project exists while a card on the Board has it.
fun projects(cards: List<BoardCard>): List<String> =
    cards.filter { Column.of(it.board) != null }.mapNotNull { projectOf(it.project) }.distinct()
        .sortedWith(compareBy({ it.lowercase() }, { it }))

// The hues that both apps have.
enum class ProjectHue(val key: String) {
    Blue("blue"),
    Violet("violet"),
    Teal("teal"),
    Amber("amber"),
    Magenta("magenta"),
    Green("green"),
    Orange("orange"),
}

// The colour of a project's dot.
fun projectHue(name: String): ProjectHue = ProjectHue.entries[name.hashCode().mod(ProjectHue.entries.size)]

// What is remembered of the Board. A view saved before the projects has other fields, which are left out.
data class BoardView(val project: String? = null)

fun readView(text: String?): BoardView {
    val o = runCatching { Json.parseToJsonElement(text ?: "{}").jsonObject }.getOrNull()
    val project = (o?.get("project") as? JsonPrimitive)?.takeIf { it.isString }?.content
    return BoardView(projectOf(project))
}

fun viewJson(v: BoardView): String = JsonObject(mapOf("project" to JsonPrimitive(v.project))).toString()

// The project to filter by: a remembered one that no card has any more shows all.
fun shownProject(cards: List<BoardCard>, view: BoardView): String? = view.project?.takeIf { it in projects(cards) }

fun sortCards(cards: List<BoardCard>): List<BoardCard> =
    cards.sortedWith(compareBy({ it.order ?: 0.0 }, { it.made }))

// The board_order of a card dropped at index among the others of its new column.
fun dropOrder(others: List<BoardCard>, index: Int): Double {
    val orders = sortCards(others).map { it.order ?: 0.0 }
    val at = index.coerceIn(0, orders.size)
    return when {
        orders.isEmpty() -> 0.0
        at == 0 -> orders.first() - 1
        at == orders.size -> orders.last() + 1
        else -> (orders[at - 1] + orders[at]) / 2
    }
}

// Each column's shown cards in order.
fun viewCards(cards: List<BoardCard>, view: BoardView): Map<Column, List<BoardCard>> {
    val project = shownProject(cards, view)
    val shown = sortCards(cards).filter { project == null || projectOf(it.project) == project }
        .groupBy { Column.of(it.board) }
    return Column.entries.associateWith { shown[it].orEmpty() }
}

fun cardChats(chats: String?): List<String> = chats.orEmpty().split(Regex("\\s+")).filter { it.isNotEmpty() }

fun repoName(repo: String): String = repo.trimEnd('/').substringAfterLast('/').ifEmpty { repo }

fun movedText(col: Column) = "Moved to ${col.label}"
