package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.FieldLabel
import io.github.anshuman13.tilework.FieldSize
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.SearchField as TileworkSearch
import io.github.anshuman13.tilework.textStyle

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

private const val CARET_BAND = 120f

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

// Tilework's search field. With focus the cursor is in it when it opens empty.
@Composable
fun SearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    focus: Boolean = false
) {
    val asks = remember { FocusRequester() }
    if (focus) LaunchedEffect(Unit) { if (value.isEmpty()) asks.requestFocus() }
    TileworkSearch(value, onValueChange, placeholder, modifier.focusRequester(asks))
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
