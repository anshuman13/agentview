package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.Undoable
import no.pradhan.agentview.nativeapp.app.hub.saveFile
import no.pradhan.agentview.nativeapp.net.attempt

private const val RULE_FAILED = "Could not save the rule. Your text is still here."
private const val EDIT_FAILED = "Could not save the file. Your text is still here."
private const val RULE_UNDO_FAILED = "Could not undo the rule"

// The open file of a folder and what changes its files; `reload` reads them again after each change and `offer` shows
// its Undo.
internal class FolderState(
    private val hub: Hub,
    private val folder: String,
    private val offer: (Undoable) -> Unit,
    private val reload: () -> Unit
) {
    var open by mutableStateOf<MemoryFile?>(null)
    var saving by mutableStateOf(false)
        private set

    // The last save of a file did not go through.
    var failed by mutableStateOf(false)

    private fun changed(path: String, text: String) {
        open?.takeIf { it.path == path }?.let { open = it.copy(text = text) }
        reload()
    }

    fun save(f: MemoryFile, text: String, done: () -> Unit) {
        saving = true
        hub.saveMemory(folder, f.path, text, EDIT_FAILED) { previous ->
            saving = false
            failed = previous == null
            if (previous != null) {
                changed(f.path, text.trim())
                done()
                offerUndo("Saved", f.path, previous, "Could not undo the edit")
            }
        }
    }

    private fun offerUndo(text: String, path: String, previous: String, failure: String) = offer(
        Undoable(text) {
            hub.saveMemory(folder, path, previous, failure) { if (it != null) changed(path, previous) }
        }
    )

    fun forget(f: MemoryFile) {
        saving = true
        hub.forgetMemory(folder, f, reload) { undo ->
            saving = false
            if (undo != null) {
                open = null
                reload()
                offer(undo)
            }
        }
    }

    // Adds a line to the folder's rule file, or makes `newRules` with it. The file is read again first, so a rule
    // added on the Mac meanwhile stays.
    suspend fun addRule(rule: String, newRules: String?, done: () -> Unit) {
        val rules = attempt { hub.memoryFiles(folder).filter { it.rules } }.getOrNull()
        val file = rules?.firstOrNull { it.editable }
        when {
            file != null -> append(file, rule, done)
            rules?.isEmpty() == true && newRules != null -> create(newRules, rule, done)
            else -> hub.notify(RULE_FAILED)
        }
    }

    private fun append(file: MemoryFile, rule: String, done: () -> Unit) {
        val next = appendRule(file.text, rule) ?: return
        hub.saveMemory(folder, file.path, next, RULE_FAILED) { previous ->
            if (previous != null) {
                changed(file.path, next)
                done()
                offerUndo("Rule added", file.path, previous, RULE_UNDO_FAILED)
            }
        }
    }

    private fun create(name: String, rule: String, done: () -> Unit) {
        val first = appendRule("", rule) ?: return
        hub.saveFile(name, first, RULE_FAILED) { ok ->
            if (ok) {
                reload()
                done()
                offer(
                    Undoable("Rule added") { hub.saveFile(name, "", RULE_UNDO_FAILED) { reload() } }
                )
            }
        }
    }
}

// Whether the folder takes a new rule: into its rule file, or a new one when it has none.
internal fun canAddRule(files: List<MemoryFile>, newRules: String?): Boolean {
    val rules = files.filter { it.rules }
    return if (rules.isEmpty()) newRules != null else rules.any { it.editable }
}
