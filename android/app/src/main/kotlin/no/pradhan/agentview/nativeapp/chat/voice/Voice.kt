package no.pradhan.agentview.nativeapp.chat.voice

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.core.content.ContextCompat
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

fun speechError(code: Int): String? = when (code) {
    SpeechRecognizer.ERROR_CLIENT -> null
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone blocked. Allow it in the app settings"
    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech heard"
    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
    SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_SERVER_DISCONNECTED ->
        "Speech service unreachable. Check the connection"
    SpeechRecognizer.ERROR_AUDIO -> "The microphone could not record"
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The microphone is in use by another app"
    SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "Too many voice requests. Try again in a moment"
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
        "Speech recognition does not support this language yet"
    else -> "Voice input failed"
}

// How long a stop waits for the recognizer's last result before it cancels the session.
const val STOP_WAIT_MS = 2000L

// The longest one dictation listens for, and how long it waits for the first or next word.
const val SESSION_MS = 10 * 60_000L
const val QUIET_MS = 60_000L

// A recognizer that ends sooner than this after it started heard no pause, it is failing.
private const val RESTART_MS = 700L

private const val LEVELS_MAX = 80

internal fun listensOn(now: Long, endsAt: Long, wordsAt: Long, listenedAt: Long) =
    now < endsAt && now - wordsAt < QUIET_MS && now - listenedAt > RESTART_MS

fun rmsLevel(db: Float): Float = ((db + 2f) / 12f).coerceIn(0f, 1f)

internal fun Bundle?.best() = this?.getStringArrayList(
    SpeechRecognizer.RESULTS_RECOGNITION
)?.firstOrNull()?.trim().orEmpty()

// continuous on Android 13+ asks for a segmented session: each pause closes a segment and the session runs until
// stopListening
// (or SESSION_MS). A recognizer that does not support it ends at the first pause with onResults, as before.
internal const val VOICE_LANGUAGE = "en-IN"

internal fun dictationIntent(continuous: Boolean = false) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, VOICE_LANGUAGE)
    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
    .apply {
        if (continuous && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            putExtra(
                RecognizerIntent.EXTRA_SEGMENTED_SESSION,
                RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS
            )
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, SESSION_MS)
        }
    }

internal fun listener(
    onPartial: (String) -> Unit,
    onResult: (String) -> Unit,
    onError: (Int) -> Unit,
    onLevel: (Float) -> Unit = {},
    onSegment: (String) -> Unit = {},
    onSessionEnd: () -> Unit = {},
) = object : RecognitionListener {
    override fun onPartialResults(b: Bundle?) { b.best().takeIf { it.isNotEmpty() }?.let(onPartial) }
    override fun onResults(b: Bundle?) = onResult(b.best())
    override fun onSegmentResults(b: Bundle) = onSegment(b.best())
    override fun onEndOfSegmentedSession() = onSessionEnd()
    override fun onError(error: Int) = onError(error)
    override fun onReadyForSpeech(p: Bundle?) = Unit
    override fun onBeginningOfSpeech() = Unit
    override fun onRmsChanged(v: Float) = onLevel(rmsLevel(v))
    override fun onBufferReceived(b: ByteArray?) = Unit
    override fun onEndOfSpeech() = Unit
    override fun onEvent(t: Int, p: Bundle?) = Unit
}

// One microphone for one field. It keeps listening through pauses, on-device when the phone has the language, until
// stop, cancel, SESSION_MS or QUIET_MS without a word.
@Stable
class VoiceControl internal constructor(private val ctx: Context) {
    var listening by mutableStateOf(false)
        private set

    // The voice level lately, newest last.
    var levels by mutableStateOf(emptyList<Float>())
        private set

    internal var onText: (String, Boolean) -> Unit = { _, _ -> }
    internal var onNotice: (String) -> Unit = {}

    // One recognizer for the control's lifetime: destroying one while the next binds drops the new session with no
    // callback.
    private var rec: SpeechRecognizer? = null
    private var session = 0
    private var heard = Heard()
    private var stopping = false
    private var onDevice = onDeviceAvailable(ctx)
    private var then: ((Boolean) -> Unit)? = null
    private var endsAt = 0L
    private var wordsAt = 0L
    private var listenedAt = 0L
    private val main = Handler(Looper.getMainLooper())

    fun start() {
        if (listening) return
        if (!onDevice && !SpeechRecognizer.isRecognitionAvailable(ctx)) {
            onNotice("Speech recognition is not available on this device")
            return
        }
        val now = SystemClock.uptimeMillis()
        heard = Heard()
        stopping = false
        then = null
        endsAt = now + SESSION_MS
        wordsAt = now
        listening = true
        listen()
    }

    // Ends the dictation and then says whether words were heard. A second call while it is stopping ends it at once.
    fun stop(done: ((Boolean) -> Unit)? = null) {
        if (!listening) return
        if (done != null) then = done
        if (stopping) {
            rec?.cancel()
            flush()
            return
        }
        stopping = true
        rec?.stopListening()
        val id = session
        // No answer to the stop: the recognizer is stuck, so a fresh one serves the next tap.
        main.postDelayed({
            if (session == id) {
                rec?.cancel()
                drop()
                flush()
            }
        }, STOP_WAIT_MS)
    }

    // Ends it without the words still being recognized.
    fun cancel() {
        session++
        rec?.cancel()
        heard = Heard()
        end()
    }

    internal fun release() {
        cancel()
        main.removeCallbacksAndMessages(null)
        drop()
    }

    private fun listen() {
        val r = rec ?: newRecognizer().also { rec = it }
        val id = ++session
        val live = { session == id }
        r.setRecognitionListener(
            listener(
                onPartial = {
                    if (live()) {
                        heard.partial(it)
                        wordsAt = SystemClock.uptimeMillis()
                        onText(it, false)
                    }
                },
                onSegment = { if (live()) close(it) },
                onResult = {
                    if (live()) {
                        close(it)
                        goOn()
                    }
                },
                onSessionEnd = { if (live()) goOn() },
                onError = { if (live()) failed(it) },
                onLevel = { if (live()) levels = (levels + it).takeLast(LEVELS_MAX) },
            )
        )
        listenedAt = SystemClock.uptimeMillis()
        r.startListening(dictationIntent(continuous = true))
    }

    private fun failed(code: Int) {
        val quiet = stopping || heard.text.isNotEmpty()
        when {
            isLanguageError(code) && onDevice && heard.text.isEmpty() -> {
                // Create the network recognizer before destroying the on-device one: destroying first drops the new
                // session.
                onDevice = false
                val old = rec
                rec = null
                listen()
                old?.destroy()
            }
            isPause(code) -> {
                close("")
                goOn()
            }
            else -> {
                if (dropsRecognizer(code)) drop()
                if (!quiet) onNotice(speechError(code) ?: "Voice input stopped. Tap the mic to try again")
                flush()
            }
        }
    }

    // A recognizer without segmented sessions ends at every pause, so it is started again.
    private fun goOn() {
        val now = SystemClock.uptimeMillis()
        if (stopping || !listensOn(now, endsAt, wordsAt, listenedAt)) {
            if (!stopping && heard.text.isEmpty()) onNotice("No speech heard")
            flush()
            return
        }
        val id = session
        main.post { if (session == id && !stopping) listen() else if (session == id) flush() }
    }

    private fun close(spoken: String) {
        val said = heard.segment(spoken)
        if (said.isEmpty()) return
        wordsAt = SystemClock.uptimeMillis()
        onText(said, true)
    }

    private fun flush() {
        session++
        close("")
        val done = then
        val words = heard.text.isNotEmpty()
        end()
        done?.invoke(words)
    }

    private fun end() {
        stopping = false
        then = null
        listening = false
        levels = emptyList()
    }

    private fun newRecognizer() = if (onDevice && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
    } else {
        SpeechRecognizer.createSpeechRecognizer(ctx)
    }

    private fun drop() {
        rec?.destroy()
        rec = null
    }
}

// The microphone for a field, and the tap that starts it: the permission is asked on first use. A new key ends what the
// old one was hearing and keeps its words.
@Composable
fun rememberVoice(
    key: Any?,
    onText: (String, Boolean) -> Unit,
    onNotice: (String) -> Unit
): Pair<VoiceControl, () -> Unit> {
    val ctx = LocalContext.current
    val voice = remember(key) { VoiceControl(ctx) }
    SideEffect {
        voice.onText = onText
        voice.onNotice = onNotice
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) voice.start() else voice.onNotice("Microphone blocked. Allow it in the app settings")
    }
    DisposableEffect(voice) { onDispose { voice.release() } }
    return voice to { if (canRecord(ctx)) voice.start() else permission.launch(Manifest.permission.RECORD_AUDIO) }
}

// Tap to dictate and tap again to stop. While listening a ring behind the mic follows the voice level.
@Composable
fun VoiceButton(onText: (String, Boolean) -> Unit, onNotice: (String) -> Unit) {
    val (voice, start) = rememberVoice(Unit, onText, onNotice)
    Box(contentAlignment = Alignment.Center) {
        if (voice.listening) ListeningRing(voice.levels.lastOrNull() ?: 0f)
        IconBtn(
            if (voice.listening) "mic-filled" else "mic",
            if (voice.listening) "Stop dictation" else "Dictate",
            { if (voice.listening) voice.stop() else start() },
            on = voice.listening
        )
    }
}

@Composable
fun ListeningRing(level: Float, size: Dp = Tokens.controlMd) {
    val resolver = LocalContext.current.contentResolver
    val motion =
        remember(resolver) { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f }
    val breath = if (motion) {
        rememberInfiniteTransition(
            label = "listen"
        ).animateFloat(
            0.85f,
            1.15f,
            infiniteRepeatable(tween(Tokens.dur * 5), RepeatMode.Reverse),
            label = "breath"
        ).value
    } else {
        1f
    }
    val voice by animateFloatAsState(if (motion) level else 0f, tween(Tokens.durFast), label = "level")
    val c = av
    Box(
        Modifier.size(
            size
        ).graphicsLayer {
            val s = breath + voice * 0.45f
            scaleX = s
            scaleY = s
        }.background(c.accentSoft, CircleShape)
    )
}

private fun onDeviceAvailable(ctx: Context) =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)

private fun isLanguageError(code: Int) =
    code == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || code == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE

private fun dropsRecognizer(code: Int) = code == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ||
    code == SpeechRecognizer.ERROR_CLIENT ||
    code == SpeechRecognizer.ERROR_SERVER_DISCONNECTED

private fun canRecord(ctx: Context) =
    ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

private fun isPause(code: Int) =
    code == SpeechRecognizer.ERROR_NO_MATCH || code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
