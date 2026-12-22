package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private fun sideDraft(chat: String) = "side:$chat"

// A question for a copy of the chat (the server's /subtask). The composer's draft is left alone, and a question that
// was not sent is still there the next time.
@Composable
internal fun AskSideSheet(hub: Hub, chat: String, onDismiss: () -> Unit) {
    var text by remember(chat) { mutableStateOf(hub.drafts.get(sideDraft(chat))) }
    val focus = remember { FocusRequester() }
    fun keep(t: String) {
        text = t
        hub.drafts.set(sideDraft(chat), t)
    }
    Sheet(onDismiss, "Ask on the side", full = false) {
        LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
        Column(
            Modifier.padding(horizontal = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            Text(
                "A copy of this chat answers. This chat goes on as it is.",
                style = Type.footnote,
                color = av.fgMuted
            )
            TextField(
                text,
                ::keep,
                Modifier.focusRequester(focus),
                placeholder = "Your question",
                minLines = 2
            )
            Button(
                "Ask",
                {
                    val question = text.trim()
                    keep("")
                    hub.submit("/subtask $question", false, saved = question) {
                        hub.drafts.set(sideDraft(chat), question)
                    }
                    onDismiss()
                },
                variant = ButtonVariant.Filled,
                enabled = text.isNotBlank(),
                fill = true
            )
        }
    }
}
