package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette

// Tilework's parts put together the way more than one page of Mekk needs them.

@Composable
fun PageBody(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier.fillMaxSize().background(palette.bg)) { content() }
}

// The card a chat asks with (a permission, a plan, a question, an Auto mode block, a review of changes). The Panel, one
// header line (the title, or a muted label with `muted`, then `meta` and `trailing` at its end), then the body.
@Composable
fun AskCard(
    title: String,
    modifier: Modifier = Modifier,
    muted: Boolean = false,
    meta: String = "",
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) = Panel(modifier) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            title,
            Modifier.weight(1f),
            style = if (muted) Type.label else Type.body.copy(fontWeight = FontWeight.Medium),
            color = if (muted) palette.fgMuted else palette.fg
        )
        if (meta.isNotEmpty()) Text(meta, style = Type.body, color = palette.fgMuted)
        trailing?.invoke()
    }
    content()
}

// A page's request: still loading, what failed with one way on, or a line over data that is there from an earlier load.
@Composable
fun LoadState(what: String, load: Loaded<*>, onRetry: () -> Unit) = when {
    load.data == null && load.error.isEmpty() -> Loading("Loading $what…", small = false)
    load.data == null -> ErrorState("Could not load $what", small = false, raw = load.error, onRetry = onRetry)
    load.error.isNotEmpty() -> MoreRow("Not updated, try again", onRetry)
    else -> Unit
}

@Composable
fun openLink(): (String) -> Unit {
    val uri = LocalUriHandler.current
    return { url -> runCatching { uri.openUri(url) } }
}
