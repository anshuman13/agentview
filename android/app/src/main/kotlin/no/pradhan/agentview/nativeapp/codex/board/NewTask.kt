package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson

const val NEW_TASK_PREF = "board.new"

@Serializable
private data class KeptTask(
    val title: String = "",
    val text: String = "",
    val board: String = Column.Unrefined.key,
    val project: String? = null
)

// The task that is being written. It waits on this phone until it is made.
class NewTask(private val kv: KeyValue) {
    private var now by mutableStateOf(kv.decodeOrKeep(NEW_TASK_PREF, KeptTask.serializer(), KeptTask()))

    val title get() = now.title
    val text get() = now.text
    val column get() = Column.of(now.board) ?: Column.Unrefined
    val project get() = now.project

    // Images on their way into the text. Counted here because an upload goes on when the page closes, and the page may
    // be opened again before it ends.
    val uploads = mutableIntStateOf(0)

    // Why the task cannot be made yet. Made during an upload, it would miss the image, and the next task would get it.
    val waitsFor: String?
        get() = when {
            title.isBlank() -> "Give the task a title first"
            uploads.intValue > 0 -> "Wait until the image is added"
            else -> null
        }

    // Goes on with what was typed before, else starts in the project that the Board shows.
    fun begin(project: String?) {
        if (title.isBlank() && text.isBlank()) keep(KeptTask(project = project))
    }

    fun title(to: String) = keep(now.copy(title = to))
    fun text(to: String) = keep(now.copy(text = to))
    fun column(to: Column) = keep(now.copy(board = to.key))
    fun project(to: String?) = keep(now.copy(project = to))
    fun clear() = keep(KeptTask())

    private fun keep(next: KeptTask) {
        now = next
        val kept = if (next == KeptTask()) null else protocolJson.encodeToString(KeptTask.serializer(), next)
        kv.put(NEW_TASK_PREF, kept)
    }
}
