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

    fun of(step: String): Whole? = asked[step]

    fun open(chat: String?, step: String) {
        if (asked[step] == Whole.Loading) return
        asked[step] = Whole.Loading
        scope.launch {
            attempt { load(chat, step) }
                .onSuccess { if (it == null) asked[step] = Whole.Gone else keep(step, it) }
                .onFailure { asked[step] = Whole.Failed }
        }
    }

    private fun keep(step: String, text: String) {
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

    fun open(step: String) = all.open(chat, step)
}

private const val PART_LINES = 40
private const val PART_CHARS = 4000

// A long output in parts of whole lines, each drawn only while it is in view. A very long line is split.
fun outputParts(text: String): List<String> =
    text.trimEnd('\n').lineSequence().flatMap { if (it.isEmpty()) listOf(it) else it.chunked(PART_CHARS) }
        .chunked(PART_LINES) { it.joinToString("\n") }.toList()

// Under an output that was cut: Show all of it, or why the rest does not show.
@Composable
fun RestOfOutput(result: ChatEvent, outputs: StepOutputs, modifier: Modifier = Modifier) {
    if (!result.cut) return
    val show = { outputs.open(result.toolUseId) }
    Column(
        modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        when (outputs.of(result.toolUseId)) {
            null -> Button("Show all of it", show, size = ButtonSize.Sm)
            Whole.Loading -> Button("Loading", {}, size = ButtonSize.Sm, enabled = false)
            Whole.Gone -> Line("Only the first part is shown. The rest is gone.")
            Whole.Failed -> {
                Line("The rest could not be loaded.")
                Button("Retry", show, size = ButtonSize.Sm)
            }
            is Whole.Here -> {}
        }
    }
}

@Composable
private fun Line(text: String) = Text(text, style = Type.footnote, color = av.fgMuted)
