package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CheckboxDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.material3.Checkbox as M3Checkbox
import androidx.compose.material3.RadioButton as M3RadioButton
import androidx.compose.material3.Switch as M3Switch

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
    pill: Boolean = false,
    style: TextStyle = Type.body,
    enabled: Boolean = true,
    label: String? = null,
    hint: String? = null,
    error: String? = null,
    size: FieldSize = FieldSize.Md,
) {
    if (label != null || hint != null || error != null) {
        FieldColumn(label, hint, error, modifier, enabled) {
            TextField(value, onValueChange, Modifier, placeholder, singleLine, minLines, maxLines, keyboardOptions, keyboardActions, leading, trailing, pill, style, enabled, size = size, invalid = error != null)
        }
        return
    }
    TextField(value, onValueChange, modifier, placeholder, singleLine, minLines, maxLines, keyboardOptions, keyboardActions, leading, trailing, pill, style, enabled, size = size, invalid = false)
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
    pill: Boolean,
    style: TextStyle,
    enabled: Boolean,
    size: FieldSize,
    invalid: Boolean,
) {
    val c = av
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val bring = remember { BringIntoViewRequester() }
    // The field keeps its own caret so a multi-line field can bring the caret line into view while typing, above the keyboard.
    var held by remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    val shown = if (held.text == value) held else TextFieldValue(value, TextRange(value.length))
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    LaunchedEffect(shown.selection, layout, focused) {
        val l = layout ?: return@LaunchedEffect
        if (singleLine || !focused || l.layoutInput.text.length != shown.text.length) return@LaunchedEffect
        bring.bringIntoView(l.getCursorRect(shown.selection.end).inflate(CARET_BAND))
    }
    BasicTextField(
        shown, {
            held = it
            if (it.text != value) onValueChange(it.text)
        },
        modifier.fillMaxWidth().bringIntoViewRequester(bring),
        onTextLayout = { layout = it },
        enabled = enabled,
        textStyle = style.copy(color = if (enabled) c.fg else c.fgMuted),
        cursorBrush = SolidColor(c.accent),
        singleLine = singleLine, minLines = minLines, maxLines = maxLines,
        keyboardOptions = keyboardOptions, keyboardActions = keyboardActions,
        interactionSource = interaction,
        decorationBox = { inner -> FieldFrame(value.isEmpty(), focused, placeholder, singleLine, pill, style, leading, trailing, inner, size, invalid) },
    )
}

// A text field whose caret the caller sets, which the plain String field cannot do. Typing moves the caret as usual.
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
        decorationBox = { inner -> FieldFrame(value.text.isEmpty(), focused, placeholder, singleLine, false, Type.body, null, null, inner) },
    )
}

@Composable
private fun FieldFrame(
    empty: Boolean,
    focused: Boolean,
    placeholder: String,
    singleLine: Boolean,
    pill: Boolean,
    style: TextStyle,
    leading: (@Composable () -> Unit)?,
    trailing: (@Composable () -> Unit)?,
    inner: @Composable () -> Unit,
    size: FieldSize = FieldSize.Md,
    invalid: Boolean = false,
) {
    val c = av
    val shape = RoundedCornerShape(if (pill) Tokens.radiusPill else Tokens.radius)
    Row(
        Modifier.fillMaxWidth().heightIn(
            min = size.height
        ).clip(shape).background(c.sunken).border(Tokens.hairline, fieldBorder(focused, invalid, c), shape)
            .padding(
                start = if (leading != null) Tokens.sp4 else Tokens.sp6,
                end = if (trailing != null) Tokens.sp1 else Tokens.sp6
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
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

// Search field (web .jb-search): a pill with a search glyph and a clear button.
@Composable
fun SearchField(value: String, onValueChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier) {
    TextField(
        value,
        onValueChange,
        modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp3),
        placeholder = placeholder,
        singleLine = true,
        pill = true,
        leading = { AvIcon("search", null, Tokens.iconMd, tint = av.fgMuted) },
        trailing = if (value.isNotEmpty()) { { IconBtn("close", "Clear", { onValueChange("") }) } } else null,
    )
}

// Field label above a group of controls in a sheet.
@Composable
fun FieldLabel(text: String) = Text(text, style = Type.label, color = av.fgMuted)

// Field sizes (web TextField and Select sm, md, lg): minimum heights from the control tokens; md keeps the 48dp touch row.
enum class FieldSize(val height: Dp) { Sm(Tokens.controlSm), Md(Tokens.touch), Lg(Tokens.controlLg) }

// Choice sizes (web Checkbox, Switch, Radio sm, md): sm draws the control smaller, the row keeps its 48dp target.
enum class ChoiceSize(val scale: Float) { Sm(0.8f), Md(1f) }

// The field border: err when invalid, borderStrong while focused, none at rest.
fun fieldBorder(focused: Boolean, invalid: Boolean, c: AvColors): Color = when {
    invalid -> c.err
    focused -> c.borderStrong
    else -> Color.Transparent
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
        modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f),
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

data class SelectOption(val value: String, val label: String, val enabled: Boolean = true)

// Select (web native select): a field-look trigger with the picked label and a chevron; tapping opens a Menu of the options.
@Composable
fun Select(
    value: String,
    options: List<SelectOption>,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    hint: String? = null,
    error: String? = null,
    size: FieldSize = FieldSize.Md,
    enabled: Boolean = true,
    placeholder: String = "",
) {
    val c = av
    var open by remember { mutableStateOf(false) }
    val picked = options.firstOrNull { it.value == value }?.label
    val shape = RoundedCornerShape(Tokens.radius)
    FieldColumn(label, hint, error, modifier, enabled) {
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(
                    min = size.height
                ).clip(shape).background(c.sunken).border(Tokens.hairline, fieldBorder(open, error != null, c), shape)
                    .clickable(enabled = enabled, role = Role.DropdownList, onClickLabel = label) { open = true }
                    .padding(start = Tokens.sp6, end = Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
            ) {
                Text(
                    picked ?: placeholder,
                    Modifier.weight(1f),
                    style = Type.body,
                    color = if (picked != null) c.fg else c.fgMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                AvIcon("chevron-down", null, Tokens.iconMd, tint = c.fgMuted)
            }
            Menu(open, { open = false }) {
                options.forEach { o ->
                    MenuItem(
                        o.label,
                        "",
                        {
                            open = false
                            onSelect(o.value)
                        },
                        enabled = o.enabled,
                        checked = o.value == value
                    )
                }
            }
        }
    }
}

// Checkbox (web): a yes/no saved with a form or several picks; the whole row toggles, accentFill when checked.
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
    M3Checkbox(
        checked,
        null,
        enabled = enabled,
        colors = CheckboxDefaults.colors(
            checkedColor = av.accentFill,
            uncheckedColor = av.borderStrong,
            checkmarkColor = av.onAccent
        )
    )
}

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
        colors = SwitchDefaults.colors(
            disabledCheckedTrackColor = av.accent.copy(alpha = 0.38f),
            disabledCheckedThumbColor = av.onAccent
        )
    )
}

data class RadioOption(val value: String, val label: String, val hint: String? = null, val enabled: Boolean = true)

// RadioGroup (web): one pick from 2 to 7 options shown at once, a selectable group of radio rows.
@Composable
fun RadioGroup(
    value: String?,
    options: List<RadioOption>,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    hint: String? = null,
    error: String? = null,
    size: ChoiceSize = ChoiceSize.Md,
    enabled: Boolean = true,
) = FieldColumn(label, hint, error, modifier, enabled) {
    Column(Modifier.selectableGroup()) {
        options.forEach { o ->
            val on = o.value == value
            ChoiceLine(
                o.label,
                o.hint,
                null,
                size,
                enabled && o.enabled,
                Modifier,
                Modifier.selectable(on, enabled = enabled && o.enabled, role = Role.RadioButton) { onSelect(o.value) },
                trailing = false
            ) {
                M3RadioButton(
                    on,
                    null,
                    enabled = enabled && o.enabled,
                    colors = RadioButtonDefaults.colors(
                        selectedColor = av.accentFill,
                        unselectedColor = av.borderStrong
                    )
                )
            }
        }
    }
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
    Column(modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f)) {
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
