package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import androidx.compose.material3.Checkbox as M3Checkbox
import androidx.compose.material3.Switch as M3Switch

private const val CHOICE_SM_SCALE = 0.8f
private const val DISABLED_ALPHA = 0.5f
private const val DISABLED_TRACK = 0.38f

private const val CARET_BAND = 120f

// Text field (web input): sunken fill, radius 8, hairline border only on focus.
@Composable
fun TextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    singleLine: Boolean = false,
    minLines: Int = 1,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    look: FieldLook = FieldLook.Box,
    style: TextStyle = Type.body,
    enabled: Boolean = true,
    label: String? = null,
    hint: String? = null,
    error: String? = null,
    size: FieldSize = FieldSize.Md,
) {
    if (label != null || hint != null || error != null) {
        FieldColumn(label, hint, error, modifier, enabled) {
            TextField(
                value, onValueChange, Modifier, placeholder, singleLine, minLines, maxLines, keyboardOptions,
                keyboardActions, leading, trailing, look, style, enabled, size = size, invalid = error != null
            )
        }
        return
    }
    TextField(
        value, onValueChange, modifier, placeholder, singleLine, minLines, maxLines, keyboardOptions,
        keyboardActions, leading, trailing, look, style, enabled, size = size, invalid = false
    )
}

@Composable
private fun TextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier,
    placeholder: String,
    singleLine: Boolean,
    minLines: Int,
    maxLines: Int,
    keyboardOptions: KeyboardOptions,
    keyboardActions: KeyboardActions,
    leading: (@Composable () -> Unit)?,
    trailing: (@Composable () -> Unit)?,
    look: FieldLook,
    style: TextStyle,
    enabled: Boolean,
    size: FieldSize,
    invalid: Boolean,
) {
    val c = av
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val bring = remember { BringIntoViewRequester() }
    // The field keeps its own caret so a multi-line field can bring the caret line into view while typing, above the
    // keyboard.
    var held by remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    val shown = if (held.text == value) held else TextFieldValue(value, TextRange(value.length))
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    CaretInView(bring, shown, layout, focused && !singleLine)
    BasicTextField(
        shown, {
            held = it
            if (it.text != value) onValueChange(it.text)
        },
        modifier.fillMaxWidth().bringIntoViewRequester(bring),
        visualTransformation = if (keyboardOptions.keyboardType == KeyboardType.Password) {
            PasswordVisualTransformation()
        } else {
            VisualTransformation.None
        },
        onTextLayout = { layout = it },
        enabled = enabled,
        textStyle = style.copy(color = if (enabled) c.fg else c.fgMuted),
        cursorBrush = SolidColor(c.accent),
        singleLine = singleLine, minLines = minLines, maxLines = maxLines,
        keyboardOptions = keyboardOptions, keyboardActions = keyboardActions,
        interactionSource = interaction,
        decorationBox = { inner ->
            FieldFrame(
                value.isEmpty(), focused, placeholder, singleLine, look, style, leading, trailing, inner, size, invalid
            )
        },
    )
}

// Brings the line of the caret into view while typing in a field of more lines, above the keyboard.
@Composable
private fun CaretInView(
    bring: BringIntoViewRequester,
    value: TextFieldValue,
    layout: TextLayoutResult?,
    typing: Boolean
) = LaunchedEffect(value.selection, layout, typing) {
    val l = layout ?: return@LaunchedEffect
    if (!typing || l.layoutInput.text.length != value.text.length) return@LaunchedEffect
    bring.bringIntoView(l.getCursorRect(value.selection.end).inflate(CARET_BAND))
}

// Text edited where it stands on a page, with no box around it: a title, a note, a new step.
@Composable
fun InlineField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    style: TextStyle = Type.body,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    onCaret: ((Int) -> Unit)? = null
) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val bring = remember { BringIntoViewRequester() }
    var held by remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    val shown = if (held.text == value) held else TextFieldValue(value, TextRange(value.length))
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    CaretInView(bring, shown, layout, focused && !singleLine)
    BasicTextField(
        shown,
        {
            held = it
            if (it.text != value) onValueChange(it.text)
            onCaret?.invoke(it.selection.end)
        },
        modifier.bringIntoViewRequester(bring),
        onTextLayout = { layout = it },
        textStyle = style.copy(color = av.fg),
        cursorBrush = SolidColor(av.accent),
        singleLine = singleLine,
        maxLines = maxLines,
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        interactionSource = interaction,
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text(placeholder, style = style, color = av.fgMuted)
                inner()
            }
        }
    )
}

@Composable
fun TextField(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    minLines: Int = 1,
    singleLine: Boolean = false
) {
    val c = av
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    BasicTextField(
        value, onValueChange,
        modifier.fillMaxWidth(),
        textStyle = Type.body.copy(color = c.fg),
        cursorBrush = SolidColor(c.accent),
        singleLine = singleLine, minLines = minLines,
        interactionSource = interaction,
        decorationBox = { inner ->
            FieldFrame(
                value.text.isEmpty(), focused, placeholder, singleLine, FieldLook.Box, Type.body, null, null, inner
            )
        },
    )
}

@Composable
private fun FieldFrame(
    empty: Boolean,
    focused: Boolean,
    placeholder: String,
    singleLine: Boolean,
    look: FieldLook,
    style: TextStyle,
    leading: (@Composable () -> Unit)?,
    trailing: (@Composable () -> Unit)?,
    inner: @Composable () -> Unit,
    size: FieldSize = FieldSize.Md,
    invalid: Boolean = false,
) {
    val c = av
    val shape = RoundedCornerShape(look.radius(size))
    val outlined = look == FieldLook.Outlined
    val ground = if (outlined) c.groupCard else c.sunken
    val line = fieldBorder(focused, invalid, c, if (outlined) c.borderCard else Color.Transparent)
    Row(
        Modifier.fillMaxWidth().heightIn(
            min = size.height
        ).clip(shape).background(ground).border(Tokens.hairline, line, shape)
            .padding(
                start = if (leading != null) Tokens.sp4 else Tokens.sp6,
                end = if (trailing != null) Tokens.gapXs else Tokens.sp6
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    ) {
        leading?.invoke()
        Box(Modifier.weight(1f).padding(vertical = Tokens.sp4)) {
            if (empty && placeholder.isNotEmpty()) {
                Text(
                    placeholder,
                    style = style,
                    color = c.fgMuted,
                    maxLines = if (singleLine) 1 else Int.MAX_VALUE,
                    overflow = TextOverflow.Ellipsis
                )
            }
            inner()
        }
        trailing?.invoke()
    }
}

// Search field (web .jb-search): a pill, or another look, with a search glyph and a clear button. With focus the cursor
// is in it when it opens empty.
@Composable
fun SearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    focus: Boolean = false,
    look: FieldLook = FieldLook.Pill
) {
    val asks = remember { FocusRequester() }
    if (focus) LaunchedEffect(Unit) { if (value.isEmpty()) asks.requestFocus() }
    TextField(
        value,
        onValueChange,
        modifier.focusRequester(asks).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        placeholder = placeholder,
        singleLine = true,
        look = look,
        leading = { AvIcon("search", null, Tokens.iconMd, tint = av.fgMuted) },
        trailing = if (value.isNotEmpty()) { { IconBtn("close", "Clear", { onValueChange("") }) } } else null,
    )
}

// The search pill over a long list: white, lighter grey in dark, with the faint edge of a raised button, also while you
// type.
@Composable
fun RaisedSearch(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    focus: Boolean = false
) {
    val asks = remember { FocusRequester() }
    if (focus) LaunchedEffect(Unit) { if (value.isEmpty()) asks.requestFocus() }
    Row(
        modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).heightIn(min = Tokens.touch)
            .clip(CircleShape).background(av.raised)
            .border(Tokens.hairline, av.borderCard, CircleShape)
            // A tap beside the words puts the cursor in them too.
            .pointerInput(Unit) { detectTapGestures { asks.requestFocus() } }
            .padding(horizontal = Tokens.sp6),
        Arrangement.spacedBy(Tokens.sp4),
        Alignment.CenterVertically
    ) {
        AvIcon("search", null, Tokens.iconMd, tint = av.fgMuted)
        InlineField(
            value,
            onValueChange,
            Modifier.weight(1f).focusRequester(asks),
            placeholder = placeholder,
            singleLine = true
        )
    }
}

// A search field with one filter icon beside it, in the text colour while a filter is on.
@Composable
fun FilterSearch(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    filtered: Boolean,
    onFilter: () -> Unit,
    modifier: Modifier = Modifier,
    focus: Boolean = true
) = Row(modifier.padding(end = Tokens.sp4), verticalAlignment = Alignment.CenterVertically) {
    SearchField(value, onValueChange, placeholder, Modifier.weight(1f), focus = focus)
    IconBtn("list-filter", "Filter", onFilter, on = filtered)
}

@Composable
fun FieldLabel(text: String) = Text(text, style = Type.label, color = av.fgMuted)

// Field sizes (web TextField sm, md, lg): minimum heights from the control tokens; md keeps the 48dp touch row.
enum class FieldSize(val height: Dp) { Sm(Tokens.controlSm), Md(Tokens.touch), Lg(Tokens.controlLg) }

// A grey box, a grey pill, or outlined on the ground of a card.
enum class FieldLook { Box, Pill, Outlined }

private fun FieldLook.radius(size: FieldSize) = when (this) {
    FieldLook.Box -> Tokens.radius
    FieldLook.Pill -> size.height / 2
    FieldLook.Outlined -> Tokens.radiusLg
}

// Choice sizes (web Checkbox, Switch, Radio sm, md): sm draws the control smaller, the row keeps its 48dp target.
enum class ChoiceSize(val scale: Float) { Sm(CHOICE_SM_SCALE), Md(1f) }

fun fieldBorder(focused: Boolean, invalid: Boolean, c: AvColors, rest: Color = Color.Transparent): Color = when {
    invalid -> c.err
    focused -> c.fg
    else -> rest
}

// FieldFrame (web): label above, the control, then the error in err or else one hint line, sp2 apart.
@Composable
private fun FieldColumn(
    label: String?,
    hint: String?,
    error: String?,
    modifier: Modifier,
    enabled: Boolean,
    content: @Composable () -> Unit
) {
    Column(
        modifier.fillMaxWidth().alpha(if (enabled) 1f else DISABLED_ALPHA),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        if (label != null) FieldLabel(label)
        content()
        FieldNote(hint, error)
    }
}

@Composable
private fun FieldNote(hint: String?, error: String?, indent: Dp = 0.dp) {
    val m = Modifier.padding(start = indent)
    when {
        error != null -> Text(error, m.semantics { error(error) }, style = Type.caption, color = av.err)
        hint != null -> Text(hint, m, style = Type.caption, color = av.fgMuted)
    }
}

// Checkbox (web): a yes/no saved with a form or several picks; the whole row toggles, primary when checked.
@Composable
fun Checkbox(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    error: String? = null,
    size: ChoiceSize = ChoiceSize.Md,
    enabled: Boolean = true,
) = ChoiceLine(
    label,
    hint,
    error,
    size,
    enabled,
    modifier,
    Modifier.toggleable(checked, enabled = enabled, role = Role.Checkbox, onValueChange = onCheckedChange),
    trailing = false
) {
    TickMark(checked, enabled = enabled)
}

// The box of a choice where several can be on. Its row takes the tap.
@Composable
fun TickMark(on: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true) = M3Checkbox(
    on,
    null,
    modifier,
    enabled = enabled,
    colors = CheckboxDefaults.colors(
        checkedColor = av.primary,
        uncheckedColor = av.borderStrong,
        checkmarkColor = av.onPrimary
    )
)

// The circle of a choice where one is on. Its row takes the tap.
@Composable
fun RadioMark(on: Boolean, modifier: Modifier = Modifier) = RadioButton(
    on,
    null,
    modifier,
    colors = RadioButtonDefaults.colors(selectedColor = av.primary, unselectedColor = av.borderStrong)
)

// A switch that is on is filled with ink, like the main button.
@Composable
internal fun switchColors() = SwitchDefaults.colors(
    checkedThumbColor = av.onPrimary,
    checkedTrackColor = av.primary,
    disabledCheckedThumbColor = av.onPrimary,
    disabledCheckedTrackColor = av.primary.copy(alpha = DISABLED_TRACK)
)

// Switch (web): an on/off that applies at once; label first, the track at the end, the row reads as one switch.
@Composable
fun Switch(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    size: ChoiceSize = ChoiceSize.Md,
    enabled: Boolean = true,
) = ChoiceLine(
    label,
    hint,
    null,
    size,
    enabled,
    modifier,
    Modifier.toggleable(checked, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange),
    trailing = true
) {
    M3Switch(
        checked,
        null,
        enabled = enabled,
        colors = switchColors()
    )
}

@Composable
private fun ChoiceLine(
    label: String,
    hint: String?,
    error: String?,
    size: ChoiceSize,
    enabled: Boolean,
    modifier: Modifier,
    action: Modifier,
    trailing: Boolean,
    control: @Composable () -> Unit
) {
    Column(modifier.fillMaxWidth().alpha(if (enabled) 1f else DISABLED_ALPHA)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch).then(action),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            if (!trailing) Box(Modifier.scale(size.scale)) { control() }
            Text(label, Modifier.weight(1f), style = if (size == ChoiceSize.Sm) Type.meta else Type.body, color = av.fg)
            if (trailing) Box(Modifier.scale(size.scale)) { control() }
        }
        FieldNote(hint, error, indent = if (trailing) 0.dp else Tokens.sp12 + Tokens.sp4)
    }
}
