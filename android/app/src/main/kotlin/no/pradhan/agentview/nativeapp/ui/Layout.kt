package no.pradhan.agentview.nativeapp.ui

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

// Text, Heading and Link (docs/design-system.md).

enum class TextRole { Body, Meta, Caption, Label, Reading }
enum class TextTone { Default, Muted, Danger, Ok }
enum class HeadingRole { LargeTitle, Title, Headline, Section }
fun textStyle(role: TextRole): TextStyle = when (role) {
    TextRole.Body -> Type.body
    TextRole.Meta -> Type.meta
    TextRole.Caption -> Type.caption
    TextRole.Label -> Type.label
    TextRole.Reading -> Type.reading
}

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
fun Text(
    text: String,
    modifier: Modifier = Modifier,
    role: TextRole = TextRole.Body,
    tone: TextTone = TextTone.Default,
    style: TextStyle = textStyle(role),
    color: Color = textColor(role, tone, av),
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    softWrap: Boolean = true,
    minLines: Int = 1,
    fontWeight: FontWeight? = null,
    fontStyle: FontStyle? = null,
    textAlign: TextAlign? = null,
    textDecoration: TextDecoration? = null,
    onTextLayout: ((TextLayoutResult) -> Unit)? = null,
) = M3Text(
    text, modifier, color = color, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap,
    minLines = minLines, fontWeight = fontWeight, fontStyle = fontStyle, textAlign = textAlign,
    textDecoration = textDecoration, onTextLayout = onTextLayout,
)

@Composable
fun SlotText(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    fontWeight: FontWeight? = null,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip
) =
    M3Text(text, modifier, color = color, fontWeight = fontWeight, maxLines = maxLines, overflow = overflow)

// Rich text (spans, links) with the same defaults as the role overload.
@Composable
fun Text(
    text: AnnotatedString,
    modifier: Modifier = Modifier,
    style: TextStyle = Type.body,
    color: Color = av.fg,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    softWrap: Boolean = true,
    minLines: Int = 1,
    fontWeight: FontWeight? = null,
    fontStyle: FontStyle? = null,
    textAlign: TextAlign? = null,
    inlineContent: Map<String, InlineTextContent> = emptyMap(),
    onTextLayout: (TextLayoutResult) -> Unit = {},
) = M3Text(
    text, modifier, color = color, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap,
    minLines = minLines, fontWeight = fontWeight, fontStyle = fontStyle, textAlign = textAlign,
    inlineContent = inlineContent, onTextLayout = onTextLayout,
)

@Composable
fun Heading(
    text: String,
    modifier: Modifier = Modifier,
    role: HeadingRole = HeadingRole.Title,
) = M3Text(
    text,
    modifier.semantics { heading() },
    style = headingStyle(role),
    color = headingColor(role, av),
)

@Composable
fun Link(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, role: TextRole = TextRole.Body) = M3Text(
    text,
    modifier.defaultMinSize(
        minHeight = Tokens.touch
    ).clickable(onClickLabel = text, onClick = onClick).wrapContentHeight(Alignment.CenterVertically),
    style = textStyle(role),
    color = av.link,
    textDecoration = TextDecoration.Underline,
)

@Composable
fun openLink(): (String) -> Unit {
    val uri = LocalUriHandler.current
    return { url -> runCatching { uri.openUri(url) } }
}
