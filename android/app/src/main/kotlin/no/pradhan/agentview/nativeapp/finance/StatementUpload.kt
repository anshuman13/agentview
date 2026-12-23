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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT

// Finance uploads: IB activity statement CSVs from the system picker, one by one,
// each answered in a notice.
private const val MAX_STATEMENT_BYTES = 20_000_000L

private fun displayName(ctx: Context, uri: Uri) = ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
    if (!c.moveToFirst()) {
        null
    } else {
        c.getColumnIndex(OpenableColumns.DISPLAY_NAME).let {
            if (it >= 0) c.getString(it) else null
        }
    }
} ?: uri.lastPathSegment ?: "statement.csv"

@Composable
fun rememberStatementUpload(hub: Hub, onDone: () -> Unit): () -> Unit {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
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
                    else -> hub.finance.upload(name, bytes).fold({ "$name: $it" }, { "$name: ${it.message}" })
                }
            }
            hub.notify(lines.joinToString("\n"))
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
