package no.pradhan.agentview.nativeapp.ops

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.diffParts

// What came after the pull request was read: how many commits, and the files that are different now.
data class Newer(val commits: Int, val files: Set<String>)

fun newer(read: PullRequestDetail, now: PullRequestDetail): Newer {
    val seen = read.commits.map { it.oid }.toSet()
    val (before, after) = diffParts(read.diff) to diffParts(now.diff)
    // A file without its part in the diff cannot be compared, so it counts as different.
    val files = now.files.map { it.path }.filter { after[it] == null || after[it] != before[it] }
    val gone = read.files.map { it.path } - now.files.map { it.path }.toSet()
    return Newer(now.commits.count { it.oid !in seen }, (files + gone).toSet())
}

fun newerText(n: Newer): String {
    val commits = when (n.commits) {
        0 -> "The commits changed"
        1 -> "1 commit was added"
        else -> "${n.commits} commits were added"
    }
    return "$commits and ${plural(n.files.size, "file")} ${if (n.files.size == 1) "is" else "are"} different"
}

// The version of a pull request on the page. A newer one waits until you ask for it, so Approve and Merge send only the
// commit you had in front of you.
class PullReading {
    var read by mutableStateOf<PullRequestDetail?>(null)
        private set
    var waiting by mutableStateOf<Pair<PullRequestDetail, Newer>?>(null)
        private set

    // The files to read again.
    var changed by mutableStateOf(emptySet<String>())
        private set

    suspend fun got(d: PullRequestDetail) {
        val now = read
        if (now == null || now.sha == d.sha) {
            read = d
            waiting = null
        } else {
            waiting = d to withContext(Dispatchers.Default) { newer(now, d) }
        }
    }

    fun readNew() {
        val (d, new) = waiting ?: return
        read = d
        changed = changed + new.files
        waiting = null
    }
}
