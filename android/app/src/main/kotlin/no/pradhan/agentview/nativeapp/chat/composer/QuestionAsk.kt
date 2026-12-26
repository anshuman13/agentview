package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.background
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import no.pradhan.agentview.nativeapp.app.hub.sendReplies
import no.pradhan.agentview.nativeapp.chat.later.LaterSheet
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.Pending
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

// The answers so far, whether they are on their way, and why they did not arrive.
private class Asked(private val q: Pending.Question, private val hub: Hub) {
    var half by mutableStateOf(kept())
        private set
    var sending by mutableStateOf(false)
        private set
    var failed by mutableStateOf<String?>(null)
        private set
    private val last get() = half.step + 1 >= q.questions.size
    val label get() = if (!last) "Next" else if (failed != null) "Retry" else "Send"

    // One kept by an app that still had Something else there goes on without it.
    private fun kept() = hub.keptReplies.get(q, q.questions.size).let { h ->
        h.copy(replies = h.replies.zip(q.questions) { r, ask -> r.copy(other = r.other && ask.hasOther) })
    }

    fun reply(r: Reply) = keep(half.copy(replies = half.replies.toMutableList().also { it[half.step] = r }))

    fun back() = keep(half.copy(step = half.step - 1))

    fun goOn(chat: String?) = if (last) send(chat) else keep(half.copy(step = half.step + 1))

    private fun keep(next: Half) {
        if (sending) return
        half = next
        hub.keptReplies.set(q, next)
    }

    private fun send(chat: String?) {
        // Retry also looks for the Mac again.
        if (failed != null && !hub.connected.value) hub.retry()
        sending = true
        failed = null
        hub.sendReplies(q, half.replies, chat) { why ->
            sending = why == null
            failed = why
        }
    }
}

// The questions of one request, one at a time. The answers go out together with the last one, and are kept until they
// have arrived.
@Composable
internal fun QuestionAsk(q: Pending.Question, hub: Hub) {
    val asked = remember(q.id) { Asked(q, hub) }
    val chat = LocalCardChat.current?.id
    val (step, replies) = asked.half
    val ask = q.questions.getOrNull(step) ?: return
    val total = q.questions.size
    val ready = replies[step].ready(ask) && !asked.sending
    val next = { if (ready) asked.goOn(chat) }
    var later by remember(q.id) { mutableStateOf(false) }
    val retries = asked.failed != null
    DisposableEffect(retries) {
        hub.shell.cardRetries.value = retries
        onDispose { hub.shell.cardRetries.value = false }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        asked.failed?.let { KeptNote(notSent(it)) }
        AskCard(ask.question, meta = if (total > 1) "${step + 1} of $total" else "") {
            key(step) { Choices(ask, replies[step], next, asked::reply) }
            Foot(asked.label, ready, next, { later = true }, onBack = if (step > 0) asked::back else null)
        }
    }
    if (later) LaterSheet(q, hub) { later = false }
}

// The answer did not arrive, over the card that still has it.
@Composable
private fun KeptNote(text: String) = Text(
    text,
    Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
        .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
    style = Type.subheadline,
    color = av.fg
)

// Later is on the first question only; Back leads to it.
@Composable
private fun Foot(label: String, ready: Boolean, onNext: () -> Unit, onLater: () -> Unit, onBack: (() -> Unit)?) =
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Button(
            label,
            onNext,
            variant = ButtonVariant.Filled,
            size = ButtonSize.Lg,
            enabled = ready,
            fill = true
        )
        val (other, act) = if (onBack != null) "Back" to onBack else "Later" to onLater
        Button(other, act, variant = ButtonVariant.Plain, size = ButtonSize.Lg, fill = true)
    }

// The answers of a question. Where you pick one, Something else and its field are last. Without answers
// there is only the field.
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
        if (ask.hasOther) PickRow(AskOption("Something else"), multi, reply.other, onOther)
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
internal fun PickRow(option: AskOption, multi: Boolean, on: Boolean, onPick: () -> Unit) {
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
