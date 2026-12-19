package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Text wraps by default. Every maxLines or ellipsis/clip overflow in the app must be on ONE_LINE_ALLOW with the route
// to its full text; a new cut fails here, and so does a listed cut that is gone, so the list only shrinks.
class OneLineTest {
    private val root = listOf(File("src/main/kotlin"), File("app/src/main/kotlin")).first { it.exists() }
        .resolve("no/pradhan/agentview/nativeapp")
    private val cut = Regex("""maxLines =|TextOverflow\.(Ellipsis|Clip)""")
    private val space = Regex("""\s+""")

    private val found = root.walkTopDown()
        .filter { it.extension == "kt" }
        .flatMap { f ->
            val path = f.relativeTo(root).invariantSeparatorsPath
            f.readLines().filter { cut.containsMatchIn(it) }.map { "$path: ${it.trim().replace(space, " ")}" }
        }
        .toList()
    private val listed = ONE_LINE_ALLOW.map { it.first }

    // Multiset difference: the same line cut twice in one file needs two entries.
    private fun minus(a: List<String>, b: List<String>): List<String> {
        val left = b.toMutableList()
        return a.filter { !left.remove(it) }
    }

    @Test fun findsCutsToCheck() = assertTrue(found.isNotEmpty())

    @Test fun cutsTextOnlyWhereTheAllowlistSays() =
        assertEquals("Cuts not on ONE_LINE_ALLOW", emptyList<String>(), minus(found, listed))

    @Test fun listsNoCutThatIsGone() =
        assertEquals("ONE_LINE_ALLOW entries no longer in the code", emptyList<String>(), minus(listed, found))

    @Test fun namesARouteForEveryEntry() =
        assertEquals(emptyList<String>(), ONE_LINE_ALLOW.filter { it.second.isBlank() }.map { it.first })
}
