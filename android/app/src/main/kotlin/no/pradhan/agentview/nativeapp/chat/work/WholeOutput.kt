package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// What came of asking for the whole output of a step.
sealed interface Whole {
    data object Loading : Whole

    data class Here(val text: String) : Whole

    data object Gone : Whole

    data object Failed : Whole
}

// The whole outputs you asked for, by the id of their step. load: null when the output is gone.
class WholeOutputs(
    private val scope: CoroutineScope,
    private val load: suspend (chat: String?, step: String) -> String?
) {
    private val asked = mutableStateMapOf<String, Whole>()

    // Those that are loaded, oldest first.
    private val kept = ArrayDeque<String>()

    // Those that were asked for while the step ran, so more can have come since.
    private val early = mutableSetOf<String>()

    fun of(step: String): Whole? = asked[step]

    fun open(chat: String?, step: String, runs: Boolean = false) {
        if (asked[step] == Whole.Loading) return
        asked[step] = Whole.Loading
        if (runs) early += step else early -= step
        scope.launch {
            attempt { load(chat, step) }
                .onSuccess { if (it == null) asked[step] = Whole.Gone else keep(step, it) }
                .onFailure { asked[step] = Whole.Failed }
        }
    }

    // The step has ended: what is here of it is read again.
    fun renew(chat: String?, step: String) {
        if (asked[step] !is Whole.Here || !early.remove(step)) return
        scope.launch {
            attempt { load(chat, step) }.onSuccess { if (it != null) keep(step, it) }.onFailure { early += step }
        }
    }

    private fun keep(step: String, text: String) {
        kept.remove(step)
        asked[step] = Whole.Here(text)
        kept.addLast(step)
        if (kept.size > KEPT) asked.remove(kept.removeFirst())
    }
}

// One can be a million characters.
private const val KEPT = 5

// Those of the steps of one transcript. chat: its chat or session, null for the chat on screen.
@Immutable
data class StepOutputs(private val all: WholeOutputs, private val chat: String? = null) {
    fun of(step: String): Whole? = all.of(step)

    fun open(step: String, runs: Boolean = false) = all.open(chat, step, runs)

    fun renew(step: String) = all.renew(chat, step)
}

private const val PART_LINES = 40
private const val PART_CHARS = 4000

// A long output in parts of whole lines, each drawn only while it is in view. A very long line is split.
fun outputParts(text: String): List<String> =
    text.trimEnd('\n').lineSequence().flatMap { if (it.isEmpty()) listOf(it) else it.chunked(PART_CHARS) }
        .chunked(PART_LINES) { it.joinToString("\n") }.toList()

// Under an output that was cut: Show all of it, or why the rest does not show. page: it stands at the foot of the
// page of the step, as wide as that. runs: the step does.
@Composable
fun RestOfOutput(
    result: ChatEvent,
    outputs: StepOutputs,
    modifier: Modifier = Modifier,
    page: Boolean = false,
    runs: Boolean = false
) {
    if (!result.cut) return
    val show = { outputs.open(result.toolUseId, runs) }
    val size = if (page) ButtonSize.Md else ButtonSize.Sm
    val look = if (page) ButtonVariant.Raised else ButtonVariant.Outlined
    Column(
        modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        when (outputs.of(result.toolUseId)) {
            null -> Button("Show all of it", show, variant = look, size = size, fill = page)
            Whole.Loading -> Button("Loading", {}, variant = look, size = size, enabled = false, fill = page)
            Whole.Gone -> Line("Only the first part is shown. The rest is gone.")
            Whole.Failed -> {
                Line("The rest could not be loaded.")
                Button("Retry", show, variant = look, size = size, fill = page)
            }
            is Whole.Here -> {}
        }
    }
}

@Composable
private fun Line(text: String) = Text(text, style = Type.footnote, color = av.fgMuted)
