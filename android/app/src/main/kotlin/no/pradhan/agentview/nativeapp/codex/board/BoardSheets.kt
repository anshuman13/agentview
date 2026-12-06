package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// One pick-one group under a section header: a check marks the current choice.
@Composable
private fun <T> Choices(label: String, options: List<T>, current: T, name: (T) -> String, pick: (T) -> Unit) {
    SectionHeader(label)
    Group {
        options.forEachIndexed { i, o ->
            if (i > 0) Hairline()
            ChoiceRow(name(o), checked = o == current, onClick = { pick(o) })
        }
    }
}

// A group of on and off switches, one per entry.
@Composable
private fun <T> Toggles(
    label: String,
    entries: List<T>,
    name: (T) -> String,
    on: (T) -> Boolean,
    enabled: Boolean,
    flip: (T) -> Unit
) {
    SectionHeader(label)
    Group {
        entries.forEachIndexed { i, e ->
            if (i > 0) Hairline()
            ListRow(name(e), toggle = Toggle(on(e), enabled) { flip(e) })
        }
    }
}

// The Display sheet: every view choice, the repo filter and the hidden columns; each change saves the view at once
// for every device.
@Composable
internal fun DisplaySheet(
    view: BoardView,
    repos: List<String>,
    readOnly: Boolean,
    save: (BoardView) -> Unit,
    onDismiss: () -> Unit
) {
    val set = { v: BoardView -> if (!readOnly) save(v) }
    Sheet(onDismiss, "Display", padded = false) {
        Choices("Layout", Layout.entries, view.layout, { it.label }) { set(view.copy(layout = it)) }
        Choices("Rows", Rows.entries, view.rows, { it.label }) { set(view.copy(rows = it)) }
        Choices("Ordering", Order.entries, view.order, { it.label }) { set(view.copy(order = it)) }
        Choices("Completed", Period.entries, view.period, { it.label }) { set(view.copy(period = it)) }
        Choices("Repo", listOf<String?>(null) + repos, view.repo, { it?.let(::repoName) ?: "All repos" }) {
            set(view.copy(repo = it))
        }
        Toggles("Card fields", Field.entries, { it.label }, { it in view.fields }, !readOnly) { f ->
            val on = f in view.fields
            set(view.copy(fields = if (on) view.fields - f else Field.entries.filter { it in view.fields || it == f }))
        }
        Toggles("Columns", Column.entries, { it.label }, { it !in view.hidden }, !readOnly) { c ->
            set(view.copy(hidden = if (c in view.hidden) view.hidden - c else view.hidden + c))
        }
    }
}

// New card (the FAB): a title and the column it starts in.
@Composable
internal fun AddCardSheet(add: (Column, String) -> Unit, onDismiss: () -> Unit) {
    var title by rememberSaveable { mutableStateOf("") }
    var col by rememberSaveable { mutableStateOf(Column.Ideas) }
    val done = {
        if (title.isNotBlank()) {
            add(col, title)
            onDismiss()
        }
    }
    Sheet(onDismiss, "New card", padded = false, action = {
        Button("Add", done, variant = ButtonVariant.Filled, size = ButtonSize.Sm, enabled = title.isNotBlank())
    }) {
        Group {
            TextField(
                title,
                { title = it },
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                placeholder = "Title",
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            )
        }
        Choices("Column", Column.entries.filter { it != Column.Dropped }, col, { it.label }) { col = it }
    }
}

@Composable
private fun Labeled(label: String, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        FieldLabel(label)
        content()
    }
}

// The card sheet's edits before Save.
private class CardDraft(card: Row) {
    var title by mutableStateOf(card.title.orEmpty())
    var text by mutableStateOf(card.text.orEmpty())
    var repo by mutableStateOf(card.repo.orEmpty())
    var tags by mutableStateOf(card.tags.orEmpty())
    var spec by mutableStateOf(card.spec.orEmpty())
    var est by mutableStateOf(card.estTokens?.let(::formatTokens).orEmpty())
    var col by mutableStateOf(card.column)
    var priority by mutableStateOf(card.priority)

    val parsed get() = parseTokens(est)
    val ok get() = title.isNotBlank() && parsed is Parsed.Value

    // The fields that changed, blanks cleared to null.
    fun patch(card: Row) = buildMap<String, Any?> {
        val texts = listOf("title" to title to card.title, "text" to text to card.text, "repo" to repo to card.repo)
        val more = listOf("tags" to tags to card.tags, "spec" to spec to card.spec)
        (texts + more).forEach { (kv, old) ->
            val v = kv.second.trim()
            if (v != old.orEmpty()) put(kv.first, v.ifEmpty { null })
        }
        val n = (parsed as? Parsed.Value)?.n
        if (n != card.estTokens) put("est_tokens", n)
        if (priority != card.priority) put("priority", priority.takeIf { it > 0 })
    }
}

@Composable
private fun DraftField(
    label: String,
    value: String,
    set: (String) -> Unit,
    enabled: Boolean,
    hint: String = "",
    warn: String? = null
) {
    Labeled(label) {
        TextField(
            value,
            set,
            Modifier.fillMaxWidth(),
            placeholder = hint,
            singleLine = label != "Notes",
            minLines = if (label == "Notes") 2 else 1,
            enabled = enabled
        )
        if (warn != null) Text(warn, style = Type.meta, color = av.warn)
    }
}

@Composable
private fun TokensUsed(info: CardInfo) {
    SectionHeader("Tokens used", count = formatTokens(info.used))
    Group {
        listOf(
            "Input" to info.input,
            "Output" to info.output,
            "Cache write" to info.cacheWrite,
            "Cache read" to info.cacheRead
        ).forEachIndexed { i, (name, n) ->
            if (i > 0) Hairline()
            ListRow(name, trailing = { Text(formatTokens(n), style = Type.meta, color = av.fgMuted) })
        }
    }
}

// The card sheet: every field, the column and priority as pick-one groups, the used tokens split by kind. Save
// writes what changed; a new column is a move to its end, with its snack.
@Composable
internal fun CardSheet(
    card: Row,
    info: CardInfo?,
    readOnly: Boolean,
    save: (Map<String, Any?>, Column?) -> Unit,
    onDismiss: () -> Unit
) {
    val d = remember(card.key) { CardDraft(card) }
    val on = !readOnly
    val done = {
        save(d.patch(card), d.col.takeIf { it != card.column })
        onDismiss()
    }
    val action: (@Composable () -> Unit)? = if (readOnly) {
        null
    } else {
        { Button("Save", done, variant = ButtonVariant.Filled, size = ButtonSize.Sm, enabled = d.ok) }
    }
    Sheet(onDismiss, "Card", padded = false, action = action) {
        Group {
            DraftField("Title", d.title, { d.title = it }, on)
            DraftField("Notes", d.text, { d.text = it }, on)
            DraftField("Repo", d.repo, { d.repo = it }, on, "Folder path")
            DraftField("Tags", d.tags, { d.tags = it }, on)
            val bad = "Write a number such as 400k or 2M".takeIf { d.parsed is Parsed.Invalid }
            DraftField("Estimate", d.est, { d.est = it }, on, "400k or 2M", bad)
            val missing = "Spec not found".takeIf { card.spec != null && info?.missing == true }
            DraftField("Spec", d.spec, { d.spec = it }, on, ".agentview/specs/name.md", missing)
        }
        Choices("Column", Column.entries, d.col, { it.label }) { if (on) d.col = it }
        Choices("Priority", PRIORITY.indices.toList(), d.priority, { PRIORITY[it] }) { if (on) d.priority = it }
        if (info != null && info.used > 0) TokensUsed(info)
    }
}
