package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceControl
import no.pradhan.agentview.nativeapp.chat.voice.rememberVoice
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.LevelLine
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

// Dictation into the composer's own text.
@Stable
internal class ComposerDictation(
    private val hub: Hub,
    private val s: ComposerState,
    private val words: Dictation,
    val voice: VoiceControl,
    private val start: () -> Unit
) {
    // Started with Talk: it has no Stop, and its prompt is marked as spoken.
    var talking by mutableStateOf(false)
        private set

    fun dictate() = begin(false)

    fun talk() = begin(true)

    fun typed(next: TextFieldValue) = words.typed(next.text, next.selection.end)

    fun stop() = voice.stop()

    fun cancel() {
        voice.cancel()
        val (text, caret) = words.undo(s.text.text, s.text.selection.end)
        s.set(TextFieldValue(text, TextRange(caret)))
    }

    fun send(uploading: Int) = voice.stop {
        if (s.full.isBlank()) hub.notify("No speech heard") else s.submit(false, uploading, voice = talking)
    }

    private fun begin(talk: Boolean) {
        talking = talk
        words.begin(s.text.text)
        start()
    }
}

@Composable
internal fun rememberComposerDictation(hub: Hub, s: ComposerState): ComposerDictation {
    val words = remember(s) { Dictation() }
    val (voice, start) = rememberVoice(s, { spoken, final ->
        words.apply(s.text.text, s.text.selection.end, spoken, final)?.let { (text, caret) ->
            s.set(TextFieldValue(text, TextRange(caret)))
        }
    }, { hub.notify(it) })
    return remember(s, voice) { ComposerDictation(hub, s, words, voice, start) }
}

@Composable
internal fun RowScope.DictationControls(d: ComposerDictation, uploading: Int) {
    LevelLine({ d.voice.levels }, Modifier.weight(1f).padding(horizontal = Tokens.sp4))
    if (!d.talking) IconBtn("debug-stop", "Stop dictation", d::stop)
    SendCircle("Send", uploading == 0, { d.send(uploading) }) {
        AvIcon("arrow-up", null, Tokens.iconLg, tint = if (uploading == 0) av.bg else av.fgFaint)
    }
}
