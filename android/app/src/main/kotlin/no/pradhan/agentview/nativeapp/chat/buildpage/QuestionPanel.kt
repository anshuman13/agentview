package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.InlineField
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.resting
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.answerAct
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.app.hub.answerBuild
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.chat.composer.HeldLine
import no.pradhan.agentview.nativeapp.chat.composer.answeredLine
import no.pradhan.agentview.nativeapp.chat.composer.moreAfter
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NeedsAnswer
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.select

// The ring of a picked answer, which leaves a small dot free.
private val PICKED = Tokens.radiusSm

@Composable
internal fun rememberAsks(page: BuildPage, build: EngineBuild): List<Question> {
    val pending by page.hub.store.state.select { it.pending }
    return remember(build, pending) { carded(build, pending) }
}

// The requests the page shows itself, which the chat's own cards leave out. The plan's page shows none.
@Composable
internal fun rememberCarded(page: BuildPage): Set<String> {
    val build = page.build
    if (page.onPlan || build == null) return emptySet()
    val asks = rememberAsks(page, build)
    return remember(asks) { asks.mapNotNull { it.request }.toSet() }
}

// A task can ask again with other words.
internal fun askKey(build: EngineBuild, q: Question) = q.request ?: "${build.id} ${q.n} ${q.needs.text}"

// The first of what waits for you, under what you just answered. from: names its task, which opens. later: how many
// cards of another kind come after the questions, and next is the first of them. given: the keys of those you just
// answered. inset: off where the page has its own edges.
@Composable
internal fun QuestionPanel(
    page: BuildPage,
    build: EngineBuild,
    asks: List<Question>,
    later: Int = 0,
    from: Boolean = false,
    inset: Boolean = true,
    given: List<String> = emptyList(),
    next: @Composable () -> Unit = {}
) {
    if (asks.isEmpty() && later == 0 && given.isEmpty()) return
    val (said, open) = asks.partition { page.hub.answers.of(askKey(build, it)) != null }
    val question = open.firstOrNull()
    // What you wrote is there again after an Undo.
    val kept = rememberSaveableStateHolder()
    UnderGiven(page, said.map { askKey(build, it) } + given, inset) {
        if (question == null) {
            next()
        } else {
            kept.SaveableStateProvider(askKey(build, question)) {
                First(page, build, question, moreAfter(open.size - 1 + later), from, inset)
            }
        }
    }
}

// The next card, under the lines of what you just answered. given: their keys.
@Composable
internal fun UnderGiven(page: BuildPage, given: List<String>, inset: Boolean = true, next: @Composable () -> Unit) {
    val answers = page.hub.answers
    val edge = if (inset) Modifier.padding(horizontal = Tokens.listPad) else Modifier
    Rest(given) {
        Column {
            for (key in given) answers.of(key)?.let { HeldLine(it, { answers.undo(key) }, edge) }
            next()
        }
    }
}

@Composable
private fun First(
    page: BuildPage,
    build: EngineBuild,
    question: Question,
    after: String?,
    from: Boolean,
    inset: Boolean
) {
    val open = question.n?.takeIf { from }?.let { n -> { page.open(Body.Task, "$n") } }
    Rest(Unit) { AskPanel(page, build, question, rememberAnswering(page, build, question), after, open, inset) }
}

// A button that answers a question.
internal class Choice(val label: String, val run: (done: (Boolean) -> Unit) -> Unit)

// How a question is answered. two: with one of two buttons, the last one filled. Without them you pick one of its
// answers or, with `own`, write one.
internal class Answering(
    val two: List<Choice> = emptyList(),
    val own: Boolean = false,
    val send: (text: String, done: (Boolean) -> Unit) -> Unit
)

@Composable
private fun rememberAnswering(page: BuildPage, build: EngineBuild, question: Question): Answering {
    val pending by page.hub.store.state.select { it.pending }
    val request = question.request
    val tell = { line: String, act: JsonObject ->
        page.hub.answerBuild(askKey(build, question), page.chat, build.id, line, act)
    }
    val send = { text: String ->
        if (request == null) {
            tell(answeredLine(listOf(text)), answerAct(question, text))
        } else {
            page.hub.answer(request, mapOf(question.needs.text to text), page.chat)
        }
    }
    val permission = pending.firstOrNull { it.id == request } as? Pending.Permission
    val n = question.n
    val two = when {
        question.step && n != null -> listOf(
            Choice("Skip") { tell("Skipped", BuildActs.setAside(n)) },
            Choice(AGAIN) { send(AGAIN) }
        )
        permission != null -> listOf(false, true).map { allow ->
            Choice(if (allow) "Allow" else "Deny") { page.hub.permission(permission, allow, chat = page.chat) }
        }
        else -> emptyList()
    }
    // The check command is one of two, so it takes no words of your own.
    return Answering(two, own = n != null) { text, _ -> send(text) }
}

private const val AGAIN = "Run it again"

// One question. read: what the page last read, until which the buttons rest once an answer is sent.
@Composable
internal fun AskPanel(
    page: BuildPage,
    read: Any,
    question: Question,
    how: Answering,
    after: String?,
    onFrom: (() -> Unit)?,
    inset: Boolean = true
) {
    var sending by remember(read) { mutableStateOf(false) }
    val enabled = !sending && !page.hub.readOnly && !resting
    val send = { run: (done: (Boolean) -> Unit) -> Unit ->
        sending = true
        run { taken -> if (!taken) sending = false }
    }
    val edge = if (inset) Modifier.padding(horizontal = Tokens.listPad) else Modifier
    Panel(edge.padding(vertical = Tokens.sp6)) {
        Asked(question, onFrom)
        Command(question.needs.command)
        if (how.two.isEmpty()) {
            Answers(question, how.own, after, enabled) { text -> send { done -> how.send(text, done) } }
        } else {
            Choices(how.two, after, enabled) { send(it.run) }
        }
    }
}

@Composable
private fun Choices(two: List<Choice>, after: String?, enabled: Boolean, onPick: (Choice) -> Unit) = CardFoot(after) {
    two.forEachIndexed { i, choice ->
        val variant = if (i == two.lastIndex) ButtonVariant.Filled else ButtonVariant.Outlined
        Button(choice.label, { onPick(choice) }, variant = variant, enabled = enabled)
    }
}

@Composable
internal fun From(title: String, onOpen: () -> Unit) = Row(
    Modifier.clickable(onClickLabel = "Open the task", onClick = onOpen).padding(bottom = Tokens.sp2),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    OneLine(title, Modifier.weight(1f, fill = false), style = Type.footnote, color = palette.fgMuted, inRow = true)
    TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
}

@Composable
private fun Asked(question: Question, onFrom: (() -> Unit)?) = Column {
    if (onFrom != null) From(question.title, onFrom)
    val needs = question.needs
    Text(
        needs.text,
        Modifier.semantics { heading() },
        style = Type.body.copy(fontWeight = FontWeight.Medium),
        color = palette.fg
    )
    if (!needs.example.isNullOrEmpty()) {
        Text(needs.example, Modifier.padding(top = Tokens.sp2), style = Type.body, color = palette.fg)
    }
}

// Whole, however long it is.
@Composable
private fun Command(command: String?) {
    if (command.isNullOrEmpty()) return
    Text(
        command,
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radius)).background(palette.hover)
            .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        style = Mono,
        color = palette.fg
    )
}

// The foot of the card: how many come after this one, and its buttons.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CardFoot(after: String? = null, buttons: @Composable () -> Unit) = Row(
    Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    if (after != null) Text(after, Modifier.weight(1f), style = Type.footnote, color = palette.fgMuted)
    FlowRow(
        if (after != null) Modifier else Modifier.weight(1f),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)
    ) { buttons() }
}

// What you picked or typed. One takes the place of the other.
@Stable
private class Reply(picked: String? = null, typed: String = "") {
    var picked by mutableStateOf(picked)
        private set
    var typed by mutableStateOf(typed)
        private set
    val text get() = picked ?: typed.trim()

    fun pick(answer: String) {
        picked = answer
        typed = ""
    }

    fun type(words: String) {
        typed = words
        if (words.isNotBlank()) picked = null
    }

    companion object {
        val saver = listSaver<Reply, String?>({ listOf(it.picked, it.typed) }, { Reply(it[0], it[1].orEmpty()) })
    }
}

// Nothing is picked in advance.
@Composable
private fun Answers(question: Question, own: Boolean, after: String?, enabled: Boolean, onSend: (String) -> Unit) {
    val answers = question.needs.answers
    val reply = rememberSaveable(saver = Reply.saver) { Reply() }
    if (answers.isNotEmpty()) {
        Column(Modifier.selectableGroup()) {
            answers.forEach { a -> AnswerRow(a, reply.picked == a.text, enabled) { reply.pick(a.text) } }
        }
    }
    if (own) {
        val hint = if (answers.isEmpty()) "Write your answer" else "Or write your own answer"
        WriteField(reply.typed, reply::type, hint)
    }
    CardFoot(after) {
        val ready = enabled && reply.text.isNotEmpty()
        Button("Answer", { onSend(reply.text) }, variant = ButtonVariant.Filled, enabled = ready)
    }
}

@Composable
private fun AnswerRow(answer: NeedsAnswer, on: Boolean, enabled: Boolean, onPick: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clip(RoundedCornerShape(Tokens.radius))
        .selectable(on, enabled, Role.RadioButton, onClick = onPick)
        .padding(horizontal = Tokens.sp4, vertical = Tokens.sp4),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    Box(
        Modifier.padding(top = Tokens.gapXs).size(Tokens.icon)
            .border(if (on) PICKED else Tokens.stroke, if (on) palette.fg else palette.fgMuted, CircleShape)
    )
    Column(Modifier.weight(1f)) {
        Text(answer.text, style = Type.body.copy(fontWeight = FontWeight.Medium), color = palette.fg)
        if (answer.result.isNotEmpty()) Text(answer.result, style = Type.footnote, color = palette.fgMuted)
    }
}

// The box of a card to write in.
@Composable
internal fun WriteField(text: String, onText: (String) -> Unit, hint: String) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Box(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clip(shape)
            .border(Tokens.hairline, palette.border, shape).padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        contentAlignment = Alignment.CenterStart
    ) { InlineField(text, onText, hint, Modifier.fillMaxWidth(), placeholder = hint) }
}
