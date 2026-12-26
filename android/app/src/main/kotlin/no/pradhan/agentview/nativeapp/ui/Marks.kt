package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.colors.TileworkColors
import io.github.anshuman13.tilework.hexagonOf
import io.github.anshuman13.tilework.palette

// Which of Tilework's marks says what a task, a chat or a project of Mekk is at, and in which of its colours.

enum class RingState(val label: String?, val icon: String, private val pick: (TileworkColors) -> Color) {
    Task(null, "mark-empty", { it.fgMuted }),
    NeedsYou("Needs you", "mark-question", { it.warn }),
    Working("Working", "mark-working", { it.warn }),
    Ready("Ready", "mark-dot", { it.ok }),
    Done("Done", "mark-done", { it.ok }),
    Failed("Failed", "mark-failed", { it.err });

    @Composable
    fun color(): Color = pick(palette)
}

@Composable
fun StateRing(state: RingState, modifier: Modifier = Modifier) =
    TileworkIcon(state.icon, state.label, Tokens.icon, modifier, state.color())

// What a chat does, told by its shape and not only by its colour. A quiet chat has none.
enum class ChatSign(val label: String, val icon: String, private val pick: (TileworkColors) -> Color) {
    NeedsYou("Needs you", "mark-question", { it.warn }),
    Working("Working", "mark-working", { it.warn }),
    Stopped("Stopped", "mark-failed", { it.err }),
    NewReply("New reply", "mark-dot", { it.fg }),
    Ready("Ready", "mark-done", { it.ok }),

    // It ended without a result.
    Ended("Stopped", "mark-empty", { it.fgMuted });

    @Composable
    fun color(): Color = pick(palette)
}

@Composable
fun SignIcon(sign: ChatSign, modifier: Modifier = Modifier, label: String = sign.label) =
    TileworkIcon(sign.icon, label, Tokens.icon, modifier, sign.color())

// How far a task is: loose while nobody shaped it, waiting to start, half done and done.
enum class Stage(val icon: String, private val pick: (TileworkColors) -> Color) {
    Loose("mark-dashed", { it.fgMuted }),
    Waiting("mark-empty", { it.fgMuted }),
    Half("mark-half", { it.warn }),
    Asks("mark-question", { it.warn }),
    Out("mark-minus", { it.fgMuted }),
    Done("mark-done", { it.ok });

    @Composable
    fun color(): Color = pick(palette)
}

@Composable
fun StageMark(stage: Stage, modifier: Modifier = Modifier, desc: String? = null) =
    TileworkIcon(stage.icon, desc, Tokens.icon, modifier, stage.color())

// How far a project is, as a hexagon that fills. What asks or was left out reads as it does on a task.
@Composable
fun ProjectMark(stage: Stage, modifier: Modifier = Modifier, percent: Int = 0) {
    val icon = when (stage) {
        Stage.Asks, Stage.Out -> stage.icon
        Stage.Done -> "hexagon-done"
        else -> hexagonOf(percent)
    }
    TileworkIcon(icon, null, Tokens.icon, modifier, stage.color())
}
