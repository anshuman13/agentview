package no.pradhan.agentview.nativeapp.ops

import kotlinx.coroutines.runBlocking
import no.pradhan.agentview.nativeapp.workspace.PrFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PullReadingTest {
    private fun part(path: String, blob: String) = "diff --git a/$path b/$path\nindex 0..$blob\nBinary files differ\n"

    private fun version(sha: String, commits: List<String>, blobs: Map<String, String?>) = PullRequestDetail(
        sha = sha,
        files = blobs.keys.map { PrFile(it) },
        commits = commits.map { PrCommit(it) },
        diff = blobs.entries.filter { it.value != null }.joinToString("") { part(it.key, it.value!!) }
    )

    private val first = version("b", listOf("a", "b"), mapOf("same" to "1", "edited" to "1", "removed" to "1"))

    @Test fun aNewVersionWaitsUntilYouReadItAndMarksOnlyWhatIsDifferent() = runBlocking {
        val on = PullReading()
        on.got(first)
        val second = version(
            "d",
            listOf("a", "b", "c", "d"),
            mapOf("same" to "1", "edited" to "2", "new" to "1", "tooLarge" to null)
        )
        on.got(second)
        assertEquals("b", on.read?.sha)
        assertEquals(Newer(2, setOf("edited", "new", "tooLarge", "removed")), on.waiting?.second)
        on.readNew()
        assertEquals("d", on.read?.sha)
        assertNull(on.waiting)
        assertEquals(setOf("edited", "new", "tooLarge", "removed"), on.changed)
    }

    @Test fun theSameCommitOnlyUpdatesThePage() = runBlocking {
        val on = PullReading()
        on.got(first)
        on.got(first.copy(body = "New text"))
        assertEquals("New text", on.read?.body)
        assertNull(on.waiting)
    }

    @Test fun theLineCountsCommitsAndFiles() {
        assertEquals("1 commit was added and 1 file is different", newerText(Newer(1, setOf("a"))))
        assertEquals("2 commits were added and 3 files are different", newerText(Newer(2, setOf("a", "b", "c"))))
        assertEquals("The commits changed and 0 files are different", newerText(Newer(0, emptySet())))
    }
}
