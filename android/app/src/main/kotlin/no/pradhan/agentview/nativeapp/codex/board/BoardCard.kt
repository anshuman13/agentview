package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Progress
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tile
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.text.DateFormat
import java.util.Date
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

val PRIORITY = listOf("None", "Low", "Medium", "High")
private val PRIORITY_ICON = listOf("circle-slash", "arrow-down", "dash", "arrow-up")
private val META_ORDER = listOf(Field.Priority, Field.Spec, Field.Tokens, Field.Pr, Field.Tags)

// The spent and estimated tokens of cards; null until something was spent.
internal fun spentChip(cards: List<ItemRow>, info: Map<String, CardInfo>): Chip? {
    val used = cards.sumOf { info[it.id]?.used ?: 0L }
    return if (used > 0) tokenChip(used, cards.sumOf { it.estTokens ?: 0L }) else null
}

private fun spentChip(card: ItemRow, info: CardInfo?): Chip? =
    info?.used?.takeIf { it > 0 }?.let { tokenChip(it, card.estTokens) }

@Composable
private fun MetaItem(icon: String, text: String, warn: Boolean = false) {
    val tint = if (warn) av.warn else av.fgMuted
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        AvIcon(icon, null, Tokens.iconSm, tint = tint)
        Text(text, style = Type.meta, color = tint)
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

@Composable
private fun MetaFor(f: Field, card: ItemRow, info: CardInfo?) {
    when (f) {
        Field.Priority -> MetaItem(PRIORITY_ICON[card.priority], PRIORITY[card.priority])
        Field.Spec -> info?.let { SpecMeta(it) }
        Field.Tokens -> spentChip(card, info)?.let { MetaItem("pulse", it.text, it.over) }
        Field.Tags -> MetaItem("tag", card.tags.orEmpty().trim().split(Regex("\\s+")).joinToString(" "))
        else -> Unit
    }
}

private fun hasMeta(f: Field, card: ItemRow, info: CardInfo?) = when (f) {
    Field.Priority -> card.priority > 0
    Field.Spec -> card.spec != null && (info?.missing == true || info?.total != null)
    Field.Tokens -> spentChip(card, info) != null
    Field.Tags -> !card.tags.isNullOrBlank()
    else -> false
}

private fun created(t: Long) = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(t))

// A card on the ui Tile: the repo as the context line, the title and the meta row. A tap opens its sheet, which has all
// its actions; a long press picks it up (the drag modifier comes from the page).
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BoardItem(
    card: ItemRow,
    info: CardInfo?,
    fields: List<Field>,
    context: String?,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    lifted: Boolean = false,
) {
    val meta = META_ORDER.filter { it in fields && hasMeta(it, card, info) }
    Tile(onOpen, modifier, lifted = lifted, onClickLabel = "Open") {
        if (context != null) {
            Text(context, style = Type.meta, color = av.fgMuted)
        }
        Text(card.title?.ifBlank { null } ?: "Untitled", style = Type.body, color = av.fg)
        if (meta.isNotEmpty()) {
            FlowRow(
                Modifier.padding(top = Tokens.sp4),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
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
}
