package no.pradhan.agentview.nativeapp.ui

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class UiRulesTest {
    private val dir = listOf(File("src/main/kotlin"), File("app/src/main/kotlin")).first { it.exists() }

    private fun lines(skip: (File) -> Boolean = { false }) = dir.walkTopDown()
        .filter { it.extension == "kt" && it.name != "Codicons.kt" && it.name != "Tokens.kt" && !skip(it) }
        .flatMap { f -> f.readLines().mapIndexed { i, l -> Triple(f, i, l) } }
        .toList()

    private fun fails(rule: String, bad: List<Triple<File, Int, String>>) =
        assertTrue("$rule: ${bad.map { "${it.first.name}:${it.second + 1}" }}", bad.isEmpty())

    @Test fun textIsNeverFaint() {
        fails(
            "Text coloured fgFaint",
            lines().filter {
                Regex("""\bText\(""").containsMatchIn(it.third) && it.third.contains("color = av.fgFaint")
            }
        )
    }

    @Test fun textBackgroundsHaveNoAlpha() {
        val faded = Regex("""val (\w+) = .*\.copy\(alpha""")
        val bad = lines().groupBy { it.first }.flatMap { (_, ls) ->
            val names = ls.mapNotNull { faded.find(it.third)?.groupValues?.get(1) }
            ls.filter { l ->
                val bg = l.third.substringAfter("SpanStyle(", "").substringAfter("background = ", "")
                bg.contains(".copy(alpha") || names.any { Regex("""\b$it\b""").containsMatchIn(bg) }
            }
        }
        fails("Text background with .copy(alpha", bad)
    }

    @Test fun onlyUiTouchesTheClipboard() {
        val set = Regex("""\bsetText\(""")
        val bad = lines { it.path.contains("/ui/") }.filter { set.containsMatchIn(it.third) }
        fails("setText outside ui/ (use rememberCopyText)", bad)
    }
}
