package no.pradhan.agentview.nativeapp.finance.personal

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.finance.finance
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.time.LocalDate

private const val NAME_WEIGHT = 1.4f

// My finances edit sheet (web PersonalSheet): posts one change to the mini, then reloads the view. Refusals show
// inline.
@Composable
fun PersonalSheet(hub: Hub, edit: PersonalEdit, data: PersonalData, onClose: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    val first = remember(edit) { initialForm(edit, data) }
    var form by remember(edit) { mutableStateOf(first) }
    var busy by remember(edit) { mutableStateOf(false) }
    var error by remember(edit) { mutableStateOf<String?>(null) }
    val lineLabel = linesLabel(edit)
    val post: (JsonObject) -> Unit = { change ->
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
            onClose()
        } else {
            busy = true
            error = null
            scope.launch {
                hub.finance.savePersonal(change)
                    .onSuccess {
                        onSaved()
                        onClose()
                    }
                    .onFailure { error = it.message ?: "Could not save" }
                busy = false
            }
        }
    }
    val save: () -> Unit = {
        formChange(
            edit,
            form
        ).let { r -> if (r.change != null) post(r.change) else error = r.error }
    }
    val decimal = KeyboardOptions(keyboardType = KeyboardType.Decimal)
    Sheet(onClose, editTitle(edit), action = removeMenu(edit, busy, post)) {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            editFields(edit).forEach { f ->
                FieldLabel(f.label)
                TextField(
                    form.values[f.key] ?: "",
                    { v -> form = typedIn(form, first, f, v, LocalDate.now().toString()) },
                    placeholder = when (f.kind) { FieldKind.Day -> "YYYY-MM-DD"
                        FieldKind.Month -> "YYYY-MM"
                        else -> "" },
                    singleLine = true,
                    keyboardOptions = when (f.kind) {
                        FieldKind.Kroner, FieldKind.Number -> decimal
                        else -> KeyboardOptions.Default
                    },
                )
                dayNote(form, first, f)?.let { Text(it, style = Type.footnote, color = av.fgMuted) }
            }
            if (lineLabel != null) {
                FieldLabel(lineLabel)
                form.lines.forEachIndexed { i, l ->
                    val set = { line: FormLine ->
                        form = form.copy(lines = form.lines.mapIndexed { j, x -> if (j == i) line else x })
                    }
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        TextField(
                            l.name,
                            { set(l.copy(name = it)) },
                            Modifier.weight(NAME_WEIGHT),
                            placeholder = "Name",
                            singleLine = true
                        )
                        TextField(
                            l.amount,
                            { set(l.copy(amount = it)) },
                            Modifier.weight(1f),
                            placeholder = "NOK",
                            singleLine = true,
                            keyboardOptions = decimal
                        )
                        IconBtn(
                            "trash",
                            "Remove ${l.name.ifEmpty { "line ${i + 1}" }}",
                            { form = form.copy(lines = form.lines.filterIndexed { j, _ -> j != i }) }
                        )
                    }
                }
                Row {
                    Button(
                        "Add line",
                        { form = form.copy(lines = form.lines + FormLine()) },
                        size = ButtonSize.Sm,
                        icon = "add"
                    )
                }
            }
            error?.let { Text(it, style = Type.footnote, color = av.loss) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)) {
                Button("Cancel", onClose)
                Button(if (busy) "Saving…" else "Save", save, variant = ButtonVariant.Filled, enabled = !busy)
            }
        }
    }
}

// The form's menu with Remove, which asks first. Null when there is nothing to remove.
private fun removeMenu(edit: PersonalEdit, busy: Boolean, post: (JsonObject) -> Unit): (@Composable () -> Unit)? {
    val change = removeChange(edit)
    val ask = removeAsk(edit)
    if (change == null || ask == null) return null
    return {
        var asking by remember(edit) { mutableStateOf(false) }
        MoreButton { close ->
            MenuItem("Remove", "trash", {
                close()
                asking = true
            }, danger = true, enabled = !busy)
        }
        if (asking) {
            ConfirmDialog(ask.title, ask.detail, "Remove", { post(change) }, safe = true) { asking = false }
        }
    }
}
