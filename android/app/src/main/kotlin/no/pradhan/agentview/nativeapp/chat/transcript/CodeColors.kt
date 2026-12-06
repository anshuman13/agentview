package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import no.pradhan.agentview.nativeapp.workspace.HIGHLIGHT_MAX
import no.pradhan.agentview.nativeapp.workspace.Lang
import no.pradhan.agentview.nativeapp.workspace.codeLang
import no.pradhan.agentview.nativeapp.workspace.highlight
import no.pradhan.agentview.nativeapp.workspace.highlighted
import no.pradhan.agentview.nativeapp.workspace.isUnifiedDiff
import no.pradhan.agentview.nativeapp.workspace.langOfId

// A code block's text in its language's colours: shell in the Bash step colours, other languages through the file
// highlighter, plain when the language is unknown or the text is very long. Web: highlightCodeIn in codeHighlight.tsx.
@Composable
fun codeColors(text: String, lang: String): AnnotatedString {
    val id = codeLang(lang)
    if (id == "sh") return shellText(remember(text) { shellTokens(text) })
    val kind = langOfId(id)
    if (kind == Lang.Plain || text.length > HIGHLIGHT_MAX) return AnnotatedString(text)
    val lines = remember(text) { text.split('\n') }
    val spans = remember(text, kind) { highlight(text, kind) }
    val parts = lines.mapIndexed { i, line -> highlighted(line, spans.getOrNull(i).orEmpty()) }
    return buildAnnotatedString {
        parts.forEachIndexed { i, p ->
            if (i > 0) append('\n')
            append(p)
        }
    }
}

// Tool output that starts like JSON gets the JSON colours and a unified diff the diff colours (web Output in
// codeHighlight.tsx).
@Composable
fun outputColors(text: String): AnnotatedString = when {
    text.length > HIGHLIGHT_MAX -> AnnotatedString(text)
    isUnifiedDiff(text) -> codeColors(text, "diff")
    Regex("^\\s*[\\[{]").containsMatchIn(text) -> codeColors(text, "json")
    else -> AnnotatedString(text)
}
