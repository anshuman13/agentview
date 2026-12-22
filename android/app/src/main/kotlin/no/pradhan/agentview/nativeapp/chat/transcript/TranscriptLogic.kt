package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.ui.unit.Dp
import no.pradhan.agentview.nativeapp.ui.Tokens

internal fun gapAbove(older: Item?, it: Item): Dp? {
    if (older == null) return null
    val act = { i: Item -> i is Item.Step || i is Item.Agent }
    return when {
        act(older) && act(it) -> null
        (act(older) && it is Item.File) || (older is Item.File && act(it)) -> Tokens.sp2
        older is Item.User -> Tokens.sp12
        it is Item.User -> Tokens.sp12
        else -> Tokens.sp6
    }
}

internal fun gapAbove(older: FoldRow?, row: FoldRow): Dp? = when {
    older == null -> null
    older is FoldRow.Row && row is FoldRow.Row -> gapAbove(older.it, row.it)
    (older as? FoldRow.Row)?.it is Item.User -> if (row is FoldRow.Fold) Tokens.sp4 else Tokens.sp12
    (row as? FoldRow.Row)?.it is Item.User -> Tokens.sp12
    // A steps line has its own touch height around it.
    older is FoldRow.Fold || row is FoldRow.Fold -> null
    else -> Tokens.sp6
}

// A chat that opens on too few replies loads earlier pages by itself, a few times.
internal fun needsEarlier(
    replies: Int,
    earlier: Int,
    autoLoads: Int
) = replies < EARLIER_REPLIES && earlier > 0 && autoLoads < EARLIER_AUTO_PAGES

private const val EARLIER_REPLIES = 3
private const val EARLIER_AUTO_PAGES = 3
