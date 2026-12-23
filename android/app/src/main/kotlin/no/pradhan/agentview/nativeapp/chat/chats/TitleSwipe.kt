package no.pradhan.agentview.nativeapp.chat.chats

import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import no.pradhan.agentview.nativeapp.app.ChatWay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.work.openOver
import no.pradhan.agentview.nativeapp.sessions.NeedsRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import kotlin.math.abs

// Opens the next or previous open chat; false when there is none. rows is read when the swipe ends.
@Composable
internal fun rememberChatStep(hub: Hub, shown: String, rows: List<NeedsRow>): (Boolean) -> Boolean {
    var trail by remember { mutableStateOf(ChatTrail()) }
    val chat by rememberUpdatedState(shown)
    val list by rememberUpdatedState(rows)
    val go = { next: Boolean ->
        val open = hub.store.state.value.live.mapTo(mutableSetOf()) { it.id }
        val step = stepChat(trail, chat, list.map { it.id }, open, next)
        step?.at?.let {
            trail = step
            hub.openOver(it, ChatWay.Step)
        }
        step != null
    }
    return remember(hub) { go }
}

// A swipe left on the title goes to the next chat, right to the previous one. The title follows the finger, and
// springs back when the swipe was short or there is no other chat.
@Composable
internal fun Modifier.titleSwipe(onStep: (Boolean) -> Boolean): Modifier {
    var offset by remember { mutableFloatStateOf(0f) }
    val step by rememberUpdatedState(onStep)
    val haptic = LocalHapticFeedback.current
    val far = with(LocalDensity.current) { Tokens.touch.toPx() }
    return semantics {
        customActions = listOf(
            CustomAccessibilityAction("Next chat") { step(true) },
            CustomAccessibilityAction("Previous chat") { step(false) }
        )
    }.draggable(
        rememberDraggableState { offset += it },
        Orientation.Horizontal,
        onDragStopped = {
            if (abs(offset) >= far && step(offset < 0)) {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                offset = 0f
            } else {
                animate(offset, 0f) { value, _ -> offset = value }
            }
        }
    ).graphicsLayer { translationX = offset / 2 }
}
