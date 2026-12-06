package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Progress
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.text.DateFormat
import java.util.Date
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// What the server answers for a card (POST /api/board): its linked chats' tokens and its spec's task boxes.
data class CardInfo(
    val input: Long = 0,
    val output: Long = 0,
    val cacheWrite: Long = 0,
    val cacheRead: Long = 0,
    val done: Int? = null,
    val total: Int? = null,
    val missing: Boolean = false,
) {
    val used get() = input + output + cacheWrite + cacheRead
}

private fun JsonObject.n(k: String) = (this[k] as? JsonPrimitive)?.longOrNull ?: 0L

fun parseCardInfo(body: String): Map<String, CardInfo> = runCatching {
    Json.parseToJsonElement(body).jsonObject.mapValues { (_, v) ->
        val o = v.jsonObject
        val t = o["tokens"] as? JsonObject ?: JsonObject(emptyMap())
        val s = o["spec"] as? JsonObject
        CardInfo(
            t.n("input"),
            t.n("output"),
            t.n("cacheWrite"),
            t.n("cacheRead"),
            (s?.get("done") as? JsonPrimitive)?.intOrNull,
            (s?.get("total") as? JsonPrimitive)?.intOrNull,
            (s?.get("missing") as? JsonPrimitive)?.booleanOrNull == true,
        )
    }
}.getOrDefault(emptyMap())

val PRIORITY = listOf("None", "Low", "Medium", "High")
private val PRIORITY_ICON = listOf("circle-slash", "arrow-down", "dash", "arrow-up")
private val META_ORDER = listOf(Field.Priority, Field.Spec, Field.Tokens, Field.Pr, Field.Tags)

// A column's or lane's token sums: used over estimated, or used alone; null when neither is known.
fun tokensMeta(cards: List<ItemRow>, info: Map<String, CardInfo>): String? {
    val used = cards.sumOf { info[it.id]?.used ?: 0L }
    val est = cards.sumOf { it.estTokens ?: 0L }
    if (used == 0L && est == 0L) return null
    return if (est > 0) "${formatTokens(used)} / ${formatTokens(est)}" else formatTokens(used)
}

@Composable
private fun MetaItem(icon: String, text: String, warn: Boolean = false) {
    val tint = if (warn) av.warn else av.fgMuted
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        AvIcon(icon, null, Tokens.iconSm, tint = tint)
        Text(text, style = Type.meta, color = tint, maxLines = 1)
    }
}

@Composable
private fun SpecMeta(info: CardInfo) {
    if (info.missing) return MetaItem("warning", "Spec not found", true)
    val total = info.total ?: return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        Progress(info.done?.toFloat() ?: 0f, Modifier.width(Tokens.sp16), max = total.coerceAtLeast(1).toFloat())
        Text("${info.done ?: 0}/$total", style = Type.meta, color = av.fgMuted)
    }
}

// One meta item; hasMeta has already said the field has something to show.
@Composable
private fun MetaFor(f: Field, card: ItemRow, info: CardInfo?) {
    when (f) {
        Field.Priority -> MetaItem(PRIORITY_ICON[card.priority], PRIORITY[card.priority])
        Field.Spec -> info?.let { SpecMeta(it) }
        Field.Tokens -> tokenChip(info?.used, card.estTokens)?.let { MetaItem("pulse", it.text, it.over) }
        Field.Tags -> MetaItem("tag", card.tags.orEmpty().trim().split(Regex("\\s+")).joinToString(" "))
        else -> Unit
    }
}

private fun hasMeta(f: Field, card: ItemRow, info: CardInfo?) = when (f) {
    Field.Priority -> card.priority > 0
    Field.Spec -> card.spec != null && (info?.missing == true || info?.total != null)
    Field.Tokens -> tokenChip(info?.used, card.estTokens) != null
    Field.Tags -> !card.tags.isNullOrBlank()
    else -> false
}

private fun created(t: Long) = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(t))

// The card menu: Open, Move to each other column, Priority, Drop and Delete. In read-only mode only Open.
@Composable
internal fun ColumnScope.CardMenu(card: ItemRow, readOnly: Boolean, act: CardOps, dismiss: () -> Unit) {
    val run = { f: () -> Unit ->
        dismiss()
        f()
    }
    MenuItem("Open", "go-to-file", { run { act.open(card) } })
    if (readOnly) return
    MenuSeparator()
    MenuLabel("Move to")
    Column.entries.filter { it != card.column }.forEach { c ->
        MenuItem(c.label, c.icon, { run { act.moveTo(card, c) } })
    }
    MenuSeparator()
    MenuLabel("Priority")
    PRIORITY.forEachIndexed { i, p ->
        MenuItem(
            p,
            PRIORITY_ICON[i],
            { run { act.edit(card, mapOf("priority" to i.takeIf { it > 0 })) } },
            checked = card.priority == i
        )
    }
    MenuSeparator()
    if (card.column != Column.Dropped) MenuItem("Drop", "circle-slash", { run { act.drop(card) } })
    MenuItem("Delete", "trash", { run { act.remove(card) } }, danger = true)
}

// What a card's tile and menu can do; the page wires it to BoardActions.
interface CardOps {
    fun open(card: ItemRow)
    fun moveTo(card: ItemRow, col: Column)
    fun edit(card: ItemRow, patch: Map<String, Any?>)
    fun drop(card: ItemRow)
    fun remove(card: ItemRow)
}

// A card: surface on the page, 16dp padding, at least 56dp high; the repo as the context line, the state icon and a
// two-line title, the meta row, and a trailing More. A long press picks it up (the drag modifier comes from the page).
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun CardTile(
    card: ItemRow,
    info: CardInfo?,
    fields: List<Field>,
    context: String?,
    readOnly: Boolean,
    act: CardOps,
    modifier: Modifier = Modifier,
    lifted: Boolean = false,
) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val meta = META_ORDER.filter { it in fields && hasMeta(it, card, info) }
    Row(
        modifier.fillMaxWidth().defaultMinSize(minHeight = Tokens.sp24 + Tokens.sp4).clip(shape)
            .background(if (lifted) av.selected else av.surface)
            .clickable(role = Role.Button, onClickLabel = "Open") { act.open(card) }
            .padding(start = Tokens.sp8),
    ) {
        Column(Modifier.weight(1f).padding(vertical = Tokens.sp8)) {
            if (context != null) {
                Text(context, style = Type.meta, color = av.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                Box(Modifier.height(Tokens.sp12), contentAlignment = Alignment.Center) {
                    AvIcon(card.column.icon, card.column.label, Tokens.icon, tint = av.fgMuted)
                }
                Text(
                    card.title?.ifBlank { null } ?: "Untitled",
                    style = Type.body,
                    color = av.fg,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (meta.isNotEmpty()) {
                FlowRow(
                    Modifier.padding(top = Tokens.sp4),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
                    verticalArrangement = Arrangement.spacedBy(Tokens.sp2),
                    maxLines = 2
                ) { meta.forEach { MetaFor(it, card, info) } }
            }
            if (Field.Created in fields) {
                Text(
                    "Created ${created(card.toCard().made)}",
                    Modifier.padding(top = Tokens.sp4),
                    style = Type.meta,
                    color = av.fgMuted
                )
            }
        }
        val open = remember { mutableStateOf(false) }
        MoreButton(expanded = open) { dismiss -> CardMenu(card, readOnly, act, dismiss) }
    }
}

// What a column header shows: the column, its cards' count against the limit and their token sums.
class HeaderData(
    val col: Column,
    val cards: List<ItemRow>,
    val info: Map<String, CardInfo>,
    val limit: Int?,
    val showTokens: Boolean,
)

// Column header: 48dp, the state icon, the name, the muted count (or "2 of 2" against the limit) and token sums, and
// a trailing More with Set limit and Hide column. In the List a tap folds the section.
@Composable
internal fun ColumnHeader(
    h: HeaderData,
    menu: (@Composable ColumnScope.(dismiss: () -> Unit) -> Unit)?,
    modifier: Modifier = Modifier,
    onToggle: (() -> Unit)? = null,
    open: Boolean = true,
) {
    val w = wip(h.cards.size, h.limit)
    val tokens = if (h.showTokens) tokensMeta(h.cards, h.info) else null
    val toggle = if (onToggle != null) {
        Modifier.clickable(onClickLabel = if (open) "Fold" else "Unfold", onClick = onToggle)
    } else {
        Modifier
    }
    Row(
        modifier.fillMaxWidth().height(Tokens.touch).then(toggle),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        AvIcon(h.col.icon, null, Tokens.iconLg, tint = av.fgMuted)
        Text(h.col.label, style = Type.headline, color = av.fg, maxLines = 1)
        Text(
            w?.text ?: "${h.cards.size}",
            style = Type.meta,
            color = if (w?.over == true) av.warn else av.fgMuted,
            maxLines = 1
        )
        Spacer(Modifier.weight(1f))
        if (tokens != null) Text(tokens, style = Type.meta, color = av.fgMuted, maxLines = 1)
        if (menu != null) MoreButton(label = "${h.col.label} actions") { dismiss -> menu(dismiss) }
    }
}
