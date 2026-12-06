package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.material3.Text as M3Text

// Stack, Inline, Text, Heading and Link: the web ui/Layout.tsx and ui/Text.tsx twins (docs/design-system.md).

// The --sp-* steps by name; S6 is --sp-6.
enum class Gap(val dp: Dp) {
    S0(
        0.dp
    ), S1(Tokens.sp1), S2(Tokens.sp2), S3(Tokens.sp3), S4(Tokens.sp4), S5(Tokens.sp5), S6(Tokens.sp6), S7(Tokens.sp7),
    S8(Tokens.sp8), S10(Tokens.sp10), S12(Tokens.sp12), S16(Tokens.sp16), S20(Tokens.sp20), S24(Tokens.sp24),
}

enum class TextRole { Body, Meta, Caption, Label, Reading }
enum class TextTone { Default, Muted, Danger, Ok }
enum class HeadingRole { LargeTitle, Title, Headline, Section }
enum class Justify { Start, Between, End, Center }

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

fun arrangement(justify: Justify, gap: Gap): Arrangement.Horizontal = when (justify) {
    Justify.Start -> Arrangement.spacedBy(gap.dp, Alignment.Start)
    Justify.End -> Arrangement.spacedBy(gap.dp, Alignment.End)
    Justify.Center -> Arrangement.spacedBy(gap.dp, Alignment.CenterHorizontally)
    Justify.Between -> Arrangement.SpaceBetween
}

@Composable
fun Stack(
    modifier: Modifier = Modifier,
    gap: Gap = Gap.S6,
    align: Alignment.Horizontal = Alignment.Start,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier, verticalArrangement = Arrangement.spacedBy(gap.dp), horizontalAlignment = align, content = content)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Inline(
    modifier: Modifier = Modifier,
    gap: Gap = Gap.S4,
    wrap: Boolean = false,
    justify: Justify = Justify.Start,
    content: @Composable RowScope.() -> Unit,
) {
    if (wrap) {
        FlowRow(
            modifier,
            horizontalArrangement = arrangement(justify, gap),
            verticalArrangement = Arrangement.spacedBy(gap.dp),
            content = content
        )
    } else {
        Row(
            modifier,
            horizontalArrangement = arrangement(justify, gap),
            verticalAlignment = Alignment.CenterVertically,
            content = content
        )
    }
}

// role and tone pick the style and colour; feature rows with their own Type style pass style and color instead.
// color = Color.Unspecified takes the surrounding content colour (ContentColor).
@Composable
fun Text(
    text: String,
    modifier: Modifier = Modifier,
    role: TextRole = TextRole.Body,
    tone: TextTone = TextTone.Default,
    truncate: Boolean = false,
    style: TextStyle = textStyle(role),
    color: Color = textColor(role, tone, av),
    maxLines: Int = if (truncate) 1 else Int.MAX_VALUE,
    overflow: TextOverflow = if (truncate) TextOverflow.Ellipsis else TextOverflow.Clip,
    softWrap: Boolean = true,
    minLines: Int = 1,
    fontWeight: FontWeight? = null,
    fontStyle: FontStyle? = null,
    textAlign: TextAlign? = null,
    textDecoration: TextDecoration? = null,
    onTextLayout: ((TextLayoutResult) -> Unit)? = null,
) = M3Text(
    text, modifier, color = color, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap, minLines = minLines,
    fontWeight = fontWeight, fontStyle = fontStyle, textAlign = textAlign, textDecoration = textDecoration, onTextLayout = onTextLayout,
)

// Text in a slot that sets its own style and colour (a PageHeader subtitle, a toolbar label); color overrides the slot's.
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
    text, modifier, color = color, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap, minLines = minLines,
    fontWeight = fontWeight, fontStyle = fontStyle, textAlign = textAlign, inlineContent = inlineContent, onTextLayout = onTextLayout,
)

@Composable
fun Heading(
    text: String,
    modifier: Modifier = Modifier,
    role: HeadingRole = HeadingRole.Title,
    truncate: Boolean = false
) = M3Text(
    text,
    modifier.semantics { heading() },
    style = headingStyle(role),
    color = headingColor(role, av),
    maxLines = if (truncate) 1 else Int.MAX_VALUE,
    overflow = if (truncate) TextOverflow.Ellipsis else TextOverflow.Clip,
)

// A link in av.link that opens something; an action that changes something is a Button.
@Composable
fun Link(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, role: TextRole = TextRole.Body) = M3Text(
    text,
    modifier.defaultMinSize(
        minHeight = Tokens.touch
    ).clickable(onClickLabel = text, onClick = onClick).wrapContentHeight(Alignment.CenterVertically),
    style = textStyle(role),
    color = av.link,
)
