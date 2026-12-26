package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import io.github.anshuman13.tilework.Found
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.CodeBlock as TileworkCode
import io.github.anshuman13.tilework.Markdown as TileworkMarkdown

// Opens a file path named in inline code or a link, at its line; set by a chat, so file paths elsewhere stay plain.
val LocalOpenFile = staticCompositionLocalOf<((String, Int?) -> Unit)?> { null }

// Types a shell command into the chat's terminal; set by a chat outside read-only mode, so code blocks elsewhere offer
// only Copy.
val LocalRunShell = staticCompositionLocalOf<((String) -> Unit)?> { null }

// Colours a code block's text by its language; the app shell provides it so ui needs no feature code.
val LocalCodeColors = staticCompositionLocalOf<(@Composable (text: String, lang: String) -> AnnotatedString)?> { null }

// Shows a closed mermaid block as a diagram card; set by a chat for assistant replies, so other Markdown keeps the code
// block.
val LocalDiagramCard = staticCompositionLocalOf<(@Composable (src: String) -> Unit)?> { null }

// The search that found a text in this message: it stands out and comes into view.
val LocalFoundQuery = compositionLocalOf<Found?> { null }

fun runsInTerminal(lang: String) = lang.lowercase() in setOf("sh", "bash", "zsh", "shell")

// Tilework's Markdown with what a chat of Mekk does with file paths, commands and diagrams. `fresh` marks a message
// that arrived while its chat was showing, so its opening words fade in too.
@Composable
fun Markdown(
    text: String,
    modifier: Modifier = Modifier,
    streaming: Boolean = false,
    reading: Boolean = false,
    fresh: Boolean = false,
    muted: Boolean = false,
    atOnce: Boolean = false
) {
    val open = LocalOpenFile.current
    val web = openLink()
    TileworkMarkdown(
        text,
        modifier,
        streaming = streaming,
        reading = reading,
        muted = muted,
        onLink = { target ->
            // A link target may hold spaces.
            val file = filePath(target, link = true)
            if (file != null && open != null) open(file.path, file.line) else web(target)
        },
        codeIsLink = { open != null && filePath(it) != null },
        codeBlock = { code, lang, closed, found ->
            val card = LocalDiagramCard.current
            if (card != null && closed && lang.equals("mermaid", ignoreCase = true)) {
                card(code)
            } else {
                CodeBlock(code, lang, found = found)
            }
        },
        fresh = fresh,
        found = LocalFoundQuery.current,
        atOnce = atOnce
    )
}

// Tilework's code block with the colours of its language, and Run in a chat with a terminal.
@Composable
fun CodeBlock(
    text: String,
    lang: String = "",
    modifier: Modifier = Modifier,
    runnable: Boolean = true,
    found: Found? = null
) {
    val run = LocalRunShell.current?.takeIf { runnable && runsInTerminal(lang) }
    TileworkCode(text, modifier, lang = lang, colored = LocalCodeColors.current?.invoke(text, lang), found = found) {
        if (run != null) IconBtn("play", "Run in terminal", { run(text.trim()) })
    }
}
