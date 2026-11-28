package no.pradhan.agentview.nativeapp.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import no.pradhan.agentview.nativeapp.ui.runsInTerminal
import no.pradhan.agentview.nativeapp.workspace.Lang
import no.pradhan.agentview.nativeapp.workspace.highlight
import no.pradhan.agentview.nativeapp.workspace.highlighted
import no.pradhan.agentview.nativeapp.workspace.langOf

private val LANG_NAMES = mapOf("kotlin" to "kt", "typescript" to "ts", "javascript" to "js", "python" to "py", "rust" to "rs", "golang" to "go", "yml" to "yaml")

// A code block's text in its language's colours: shell in the Bash step colours, other languages through the file
// highlighter, plain when the language is unknown or the text is very long. Web: highlightCodeIn in codeHighlight.tsx.
@Composable
fun codeColors(text: String, lang: String): AnnotatedString {
    val l = lang.lowercase()
    if (runsInTerminal(l)) return shellText(remember(text) { shellTokens(text) })
    val kind = langOf("x.${LANG_NAMES[l] ?: l}")
    if (l.isEmpty() || kind == Lang.Plain || text.length > 100_000) return AnnotatedString(text)
    val lines = remember(text) { text.split('\n') }
    val spans = remember(text, kind) { highlight(text, kind) }
    val parts = lines.mapIndexed { i, line -> highlighted(line, spans.getOrNull(i).orEmpty()) }
    return buildAnnotatedString { parts.forEachIndexed { i, p -> if (i > 0) append('\n'); append(p) } }
}

// Tool output that starts like JSON gets the JSON colours (web Output in codeHighlight.tsx).
@Composable
fun outputColors(text: String): AnnotatedString =
    if (Regex("^\\s*[\\[{]").containsMatchIn(text)) codeColors(text, "json") else AnnotatedString(text)
