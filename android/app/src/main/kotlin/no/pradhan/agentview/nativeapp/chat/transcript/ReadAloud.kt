package no.pradhan.agentview.nativeapp.chat.transcript

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.voice.speechChunks
import no.pradhan.agentview.nativeapp.chat.voice.spokenText

// Reads one reply of the open chat with the phone's speech engine; it stops when the chat is left.
class ReadAloud(private val ctx: Context, private val notify: (String) -> Unit) {
    var reading by mutableStateOf<String?>(null)
        private set
    private val main = Handler(Looper.getMainLooper())
    private var engine: TextToSpeech? = null
    private var ready = false

    fun toggle(id: String, markdown: String) = if (reading == id) stop() else read(id, markdown)

    private fun read(id: String, markdown: String) {
        val chunks = speechChunks(spokenText(markdown, Int.MAX_VALUE))
        if (chunks.isEmpty()) return notify("Nothing to read in this reply")
        reading = id
        if (ready) {
            say(id, chunks)
        } else {
            engine?.shutdown()
            engine = TextToSpeech(ctx) { status -> main.post { started(status, id, chunks) } }
        }
    }

    private fun started(status: Int, id: String, chunks: List<String>) {
        ready = status == TextToSpeech.SUCCESS && engine != null
        if (reading != id) return
        if (ready) return say(id, chunks)
        reading = null
        notify("Speech output is not available")
    }

    private fun say(id: String, chunks: List<String>) {
        val tts = engine ?: return
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utterance: String?) = Unit
            override fun onDone(utterance: String?) {
                if (utterance == "$id:${chunks.lastIndex}") ended(id)
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utterance: String?) = ended(id)
        })
        chunks.forEachIndexed { i, text ->
            tts.speak(text, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, "$id:$i")
        }
    }

    private fun ended(id: String) {
        main.post { if (reading == id) reading = null }
    }

    fun stop() {
        reading = null
        engine?.stop()
    }

    fun release() {
        stop()
        engine?.shutdown()
        engine = null
        ready = false
    }
}

@Composable
internal fun rememberReadAloud(hub: Hub, chat: String): ReadAloud {
    val ctx = LocalContext.current
    val aloud = remember(chat) { ReadAloud(ctx.applicationContext, hub::notify) }
    DisposableEffect(aloud) { onDispose { aloud.release() } }
    return aloud
}
