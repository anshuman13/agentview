package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.CodeBlock
import no.pradhan.agentview.nativeapp.ui.RadioMark
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.TickMark
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private val repliesSaver = Saver<List<Reply>, String>(
    { protocolJson.encodeToString(it) },
    { protocolJson.decodeFromString<List<Reply>>(it) }
)

// The questions of one request, one at a time. The answers go out together with the last one.
@Composable
internal fun QuestionAsk(q: Pending.Question, hub: Hub) {
    var step by rememberSaveable(q.id) { mutableIntStateOf(0) }
    var replies by rememberSaveable(q.id, stateSaver = repliesSaver) { mutableStateOf(q.questions.map { Reply() }) }
    val chat = LocalCardChat.current?.id
    val ask = q.questions.getOrNull(step) ?: return
    val total = q.questions.size
    val last = step + 1 >= total
    val ready = replies[step].ready(ask)
    val next = {
        when {
            !ready -> Unit
            last -> hub.answer(q.id, q.questions.zip(replies) { a, r -> a.question to r.text(a) }.toMap(), chat)
            else -> step += 1
        }
    }
    AskCard(ask.question, meta = if (total > 1) "${step + 1} of $total" else "") {
        key(step) {
            Choices(ask, replies[step], next) { r -> replies = replies.toMutableList().also { it[step] = r } }
        }
        Foot(last, ready, next, onBack = if (step > 0) ({ step -= 1 }) else null)
    }
}

@Composable
private fun Foot(last: Boolean, ready: Boolean, onNext: () -> Unit, onBack: (() -> Unit)?) =
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Button(
            if (last) "Send" else "Next",
            onNext,
            variant = ButtonVariant.Filled,
            size = ButtonSize.Lg,
            enabled = ready,
            fill = true
        )
        if (onBack != null) Button("Back", onBack, variant = ButtonVariant.Plain, size = ButtonSize.Lg, fill = true)
    }

// The answers of a question, with Something else and its field last. Without answers there is only the field.
@Composable
private fun Choices(ask: Ask, reply: Reply, onSend: () -> Unit, onReply: (Reply) -> Unit) {
    // Only a tap on Something else brings up the keyboard.
    var tapped by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        if (ask.options.isNotEmpty()) {
            Rows(ask, reply, onReply) {
                tapped = true
                onReply(reply.pickOther(ask.multiSelect))
            }
        }
        if (reply.other || ask.options.isEmpty()) {
            AnswerField(reply.typed, tapped, onSend) { onReply(reply.copy(typed = it)) }
        }
    }
}

@Composable
private fun Rows(ask: Ask, reply: Reply, onReply: (Reply) -> Unit, onOther: () -> Unit) {
    val multi = ask.multiSelect
    Column(
        if (multi) Modifier else Modifier.selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        for (o in ask.options) PickRow(o, multi, o.label in reply.picked) { onReply(reply.pick(o.label, multi)) }
        PickRow(AskOption("Something else"), multi, reply.other, onOther)
    }
}

// Send on the keyboard goes on like the button.
@Composable
private fun AnswerField(text: String, focused: Boolean, onSend: () -> Unit, onText: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (focused) focus.requestFocus() }
    TextField(
        text,
        onText,
        Modifier.focusRequester(focus),
        placeholder = "Write your answer",
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
        keyboardActions = KeyboardActions(onSend = { onSend() })
    )
}

// One answer: a circle where you pick one, a box where you may pick several. The whole row picks it.
@Composable
private fun PickRow(option: AskOption, multi: Boolean, on: Boolean, onPick: () -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val tap = if (multi) {
        Modifier.toggleable(on, role = Role.Checkbox, onValueChange = { onPick() })
    } else {
        Modifier.selectable(on, role = Role.RadioButton, onClick = onPick)
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clip(shape)
            .border(Tokens.hairline, if (on) av.fg else av.borderCard, shape).then(tap).padding(Tokens.sp6),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        if (multi) TickMark(on) else RadioMark(on)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.gapXs)) {
            Text(option.label, style = Type.body.copy(fontWeight = FontWeight.Medium), color = av.fg)
            if (option.description.isNotEmpty()) Desc(option.description)
            if (!option.preview.isNullOrEmpty()) {
                Column(Modifier.heightIn(max = Tokens.scrollMid).verticalScroll(rememberScrollState())) {
                    CodeBlock(option.preview, runnable = false)
                }
            }
        }
    }
}
