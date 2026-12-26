package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString

// Puts text on the clipboard and shows "<what> copied" through LocalNotice, with an optional hint after it.
class CopyText internal constructor(private val clip: ClipboardManager, private val notice: ((String) -> Unit)?) {
    operator fun invoke(text: String, what: String, hint: String = "") {
        clip.setText(AnnotatedString(text))
        notice?.invoke(if (hint.isEmpty()) "$what copied" else "$what copied. $hint")
    }

    // For a page that says it in its own place.
    fun quietly(text: String) = clip.setText(AnnotatedString(text))
}

@Composable
fun rememberCopyText(): CopyText {
    val clip = LocalClipboardManager.current
    val notice = LocalNotice.current
    return remember(clip, notice) { CopyText(clip, notice) }
}

// The text on the clipboard, null when there is none. Read it only on a tap, because Android tells the user each time.
@Composable
fun rememberPasteText(): () -> String? {
    val clip = LocalClipboardManager.current
    return remember(clip) { { clip.getText()?.text?.trim()?.ifEmpty { null } } }
}
