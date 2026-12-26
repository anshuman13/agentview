package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString

// Copies without a notice, for a page that says it in its own place.
@Composable
fun rememberQuietCopy(): (String) -> Unit {
    val clip = LocalClipboardManager.current
    return remember(clip) { { clip.setText(AnnotatedString(it)) } }
}
