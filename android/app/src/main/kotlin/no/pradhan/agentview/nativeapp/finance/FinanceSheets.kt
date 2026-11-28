package no.pradhan.agentview.nativeapp.finance

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson

// Finance uploads (web/src/finance/FinanceSheets.tsx): IB activity statement CSVs from the system picker, one by one, each answered in a notice.
private const val MAX_STATEMENT_BYTES = 20_000_000L

internal fun messageOf(body: String) = runCatching { protocolJson.parseToJsonElement(body).jsonObject["message"]?.jsonPrimitive?.contentOrNull }.getOrNull() ?: ""

private fun displayName(ctx: Context, uri: Uri) = ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
    if (!c.moveToFirst()) null else c.getColumnIndex(OpenableColumns.DISPLAY_NAME).let { if (it >= 0) c.getString(it) else null }
} ?: uri.lastPathSegment ?: "statement.csv"

// Opens the picker; after the last file is sent, onDone reloads the page.
@Composable
fun rememberStatementUpload(hub: Hub, onDone: () -> Unit): () -> Unit {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        if (hub.readOnly) { hub.notice.value = READ_ONLY_SENT; return@rememberLauncherForActivityResult }
        scope.launch {
            val lines = uris.map { uri ->
                val name = displayName(ctx, uri)
                val bytes = withContext(Dispatchers.IO) {
                    runCatching { ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
                }
                when {
                    bytes == null -> "$name: could not read the file"
                    bytes.size > MAX_STATEMENT_BYTES -> "$name: larger than 20 MB"
                    else -> runCatching { hub.api.postBytes("/api/finance/upload?name=${enc(name)}", "text/csv", bytes, slow = true) }
                        .fold({ "$name: ${messageOf(it)}" }, { "$name: ${it.message}" })
                }
            }
            hub.notice.value = lines.joinToString("\n")
            onDone()
        }
    }
    return { picker.launch(arrayOf("text/csv", "text/comma-separated-values", "application/csv", "text/plain", "application/octet-stream")) }
}
