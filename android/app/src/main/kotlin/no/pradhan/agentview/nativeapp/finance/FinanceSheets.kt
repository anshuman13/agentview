package no.pradhan.agentview.nativeapp.finance

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// Finance uploads (web/src/finance/FinanceSheets.tsx): IB activity statement CSVs from the system picker, one by one, each answered in a notice.
private const val MAX_STATEMENT_BYTES = 20_000_000L

internal fun messageOf(body: String) = runCatching {
    protocolJson.parseToJsonElement(body).jsonObject["message"]?.jsonPrimitive?.contentOrNull
}.getOrNull() ?: ""

private fun displayName(ctx: Context, uri: Uri) = ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
    if (!c.moveToFirst()) {
        null
    } else {
        c.getColumnIndex(OpenableColumns.DISPLAY_NAME).let {
            if (it >= 0) c.getString(it) else null
        }
    }
} ?: uri.lastPathSegment ?: "statement.csv"

// Opens the picker; after the last file is sent, onDone reloads the page.
@Composable
fun rememberStatementUpload(hub: Hub, onDone: () -> Unit): () -> Unit {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        if (hub.readOnly) {
            hub.notice.value = READ_ONLY_SENT
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            val lines = uris.map { uri ->
                val name = displayName(ctx, uri)
                val bytes = withContext(Dispatchers.IO) {
                    runCatching { ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
                }
                when {
                    bytes == null -> "$name: could not read the file"
                    bytes.size > MAX_STATEMENT_BYTES -> "$name: larger than 20 MB"
                    else -> runCatching {
                        hub.api.postBytes(
                            "/api/finance/upload?name=${enc(name)}",
                            "text/csv",
                            bytes,
                            slow = true
                        )
                    }
                        .fold({ "$name: ${messageOf(it)}" }, { "$name: ${it.message}" })
                }
            }
            hub.notice.value = lines.joinToString("\n")
            onDone()
        }
    }
    return {
        picker.launch(
            arrayOf(
                "text/csv",
                "text/comma-separated-values",
                "application/csv",
                "text/plain",
                "application/octet-stream"
            )
        )
    }
}

// My finances edit sheet (web PersonalSheet): posts one change to the mini, then reloads the view. Refusals show inline.
@Composable
fun PersonalSheet(hub: Hub, edit: PersonalEdit, data: PersonalData, onClose: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var form by remember(edit) { mutableStateOf(initialForm(edit, data)) }
    var busy by remember(edit) { mutableStateOf(false) }
    var error by remember(edit) { mutableStateOf<String?>(null) }
    val lineLabel = linesLabel(edit)
    val remove = removeChange(edit)
    val post: (JsonObject) -> Unit = { change ->
        if (hub.readOnly) {
            hub.notice.value = READ_ONLY_SENT
            onClose()
        } else {
            busy = true
            error = null
            scope.launch {
                runCatching { hub.api.post("/api/finance/personal", change.toString()) }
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
    Sheet(onClose, editTitle(edit)) {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            editFields(edit).forEach { f ->
                FieldLabel(f.label)
                TextField(
                    form.values[f.key] ?: "",
                    { v -> form = form.copy(values = form.values + (f.key to v)) },
                    placeholder = when (f.kind) { FieldKind.Day -> "YYYY-MM-DD"
                        FieldKind.Month -> "YYYY-MM"
                        else -> "" },
                    singleLine = true,
                    keyboardOptions = if (f.kind == FieldKind.Number) decimal else KeyboardOptions.Default,
                )
            }
            if (lineLabel != null) {
                FieldLabel(lineLabel)
                form.lines.forEachIndexed { i, l ->
                    val set = { line: FormLine -> form = form.copy(lines = form.lines.mapIndexed { j, x -> if (j == i) line else x }) }
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        TextField(
                            l.name,
                            { set(l.copy(name = it)) },
                            Modifier.weight(1.4f),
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
                if (remove != null) Button("Remove", { post(remove) }, variant = ButtonVariant.Danger, enabled = !busy)
                Button("Cancel", onClose, variant = ButtonVariant.Plain)
                Button(if (busy) "Saving…" else "Save", save, variant = ButtonVariant.Filled, enabled = !busy)
            }
        }
    }
}
