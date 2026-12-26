package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.HeadingRole
import io.github.anshuman13.tilework.TextRole
import io.github.anshuman13.tilework.TextTone

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import androidx.compose.material3.Text as M3Text

fun headingStyle(role: HeadingRole): TextStyle = when (role) {
    HeadingRole.LargeTitle -> Type.largeTitle
    HeadingRole.Title -> Type.title
    HeadingRole.Headline -> Type.headline
    HeadingRole.Section -> Type.footnote
}

// Meta and caption are muted unless a tone says otherwise, like the web roles.
fun textColor(role: TextRole, tone: TextTone, c: AvColors): Color = when (tone) {
    TextTone.Muted -> c.fgMuted
    TextTone.Danger -> c.err
    TextTone.Ok -> c.ok
    TextTone.Default -> if (role == TextRole.Meta || role == TextRole.Caption) c.fgMuted else c.fg
}

fun headingColor(role: HeadingRole, c: AvColors): Color = if (role == HeadingRole.Section) c.fgMuted else c.fg

@Composable
fun openLink(): (String) -> Unit {
    val uri = LocalUriHandler.current
    return { url -> runCatching { uri.openUri(url) } }
}
