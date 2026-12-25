package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.composer.HeldLine
import no.pradhan.agentview.nativeapp.codex.AskFirst
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.ReplyEdit
import no.pradhan.agentview.nativeapp.codex.ReplyWords
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.SendingText
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.faultLine
import no.pradhan.agentview.nativeapp.codex.overview.taskKey
import no.pradhan.agentview.nativeapp.codex.rememberReply
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.LocalRests
import no.pradhan.agentview.nativeapp.ui.LocalSheetPadded
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.ui.select

// Beside two others a longer label needs more of the row.
private const val SHORT_LABEL = 6
private const val LONG_WEIGHT = 1.4f

// What Mordin says under the last message: the time, a sentence and its card, or that nothing needs you; then how many
// more wait and what is broken. It is away while a question waits for its answer, unless that could not be sent.
@Composable
internal fun MordinSays(hub: Hub, st: CodexState, profile: String?, now: Long, last: Message?, does: CardDoes) {
    val live by hub.store.state.select { it.live }
    val connected by hub.connected.collectAsStateWithLifecycle()
    WhileStarted(connected) { if (connected) hub.setup.look() }
    var writing by rememberSaveable { mutableStateOf<String?>(null) }
    val joined = does.log.joined
    val said = does.log.said
    val desk = hub.replies
    val kept = writing ?: (desk.wait.held + desk.change.held).firstOrNull()?.let(::taskKey)
    // A reply that went out is done before the sync says so.
    val items = st.items.filterNot { desk.wait.of(it.key) is Sending.Sent }
    val front = remember(live, items, st.meetings, st.briefs, profile, now / MINUTE_MS, joined, kept, said) {
        frontOf(CardRows(live, items, st.meetings, st.briefs), profile, now, joined, kept, said)
    }
    val waits = last != null && !isSettled(last.row) && replyOf(last.row, st.reached, now) != Reply.NotSent
    val card = front.card.takeIf { !waits }
    if (askOf(card) == null) SideEffect { desk.change.open = null }
    if (waits) return
    val key = card?.key ?: QUIET
    val since = remember(key) { does.log.firstSeen(key, now) }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        JustDone(desk.wait.sent, last, st, profile, now, does)
        WhenLine(cardWhen(since, last?.at, now))
        val say = if (card == null) quietLine(front.next, now) else sentenceOf(card, now, LocalMeetingTitles.current)
        if (say != null) SayText(say)
        if (card != null) {
            key(card.key) { WhatIsFirst(hub, card, now, does) { on -> writing = card.key.takeIf { on } } }
        }
        moreLine(front.more)?.let { GoLine(it, does.opens::goThrough) }
        faultLine(hub.setup.rows, st.scans)?.let { GoLine(it, does.opens::status) }
    }
}

// What you did last, over the next card.
@Composable
private fun JustDone(sent: Sending.Sent?, last: Message?, st: CodexState, profile: String?, now: Long, does: CardDoes) {
    sentShown(sent, last, profile)?.let { SentView(it, does.opens::open) }
    addedShown(does.log.added, last, now)?.let { AddedView(it, st, profile, does) }
}

@Composable
private fun WhatIsFirst(hub: Hub, card: Card, now: Long, does: CardDoes, onWriting: (Boolean) -> Unit) =
    if (card is Card.After) AfterView(card, now, hub.readOnly, does) else CardView(hub, card, now, does, onWriting)

// The day or the time over what follows.
@Composable
internal fun WhenLine(text: String) = Text(
    text,
    Modifier.fillMaxWidth().padding(top = Tokens.sp6),
    style = Type.caption,
    color = av.fgMuted,
    textAlign = TextAlign.Center
)

// Mordin's own words.
@Composable
internal fun SayText(text: String) =
    Text(text, Modifier.fillMaxWidth().padding(end = Tokens.sp12), style = Type.body, color = av.fg)

// One muted line that leads to more.
@Composable
private fun GoLine(text: String, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(onClick = onClick),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(text, Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
    AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
}

// A tap on the card opens what it is about.
@Composable
private fun CardView(hub: Hub, card: Card, now: Long, does: CardDoes, onWriting: (Boolean) -> Unit) {
    val ask = askOf(card)
    val reply = ask?.let { rememberReply(hub, it.row) }
    val editing = reply?.editing == true
    if (ask != null && reply != null) {
        val open = OpenDraft(ask.row, reply).takeIf { ask.drafted && reply.text(ask.row).isNotBlank() }
        SideEffect { hub.replies.change.open = open.takeIf { reply.sending != Sending.Posts } }
    }
    val changed by rememberUpdatedState(onWriting)
    LaunchedEffect(editing) { changed(editing) }
    val tap = if (editing) Modifier else Modifier.clickable { does.openCard(card) }
    Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).then(tap)) {
        val sending = reply?.sending
        if (ask != null && sending != null) {
            SendingText(sending, ask.row, reply.asking)
        } else {
            CardBody(card, now, hub.readOnly, reply, ask?.let { hub.replies.change.line(it.row) })
        }
        val first = ask?.let { reply?.toAsk(it.row) }
        val buttons = sending?.let(::sendingButtons) ?: buttonsOf(card, hub.readOnly, editing, first != null)
        Given(hub, askId(card)) {
            if (buttons.isNotEmpty()) CardButtons(buttons, reply, first) { does.press(it, card, reply) }
        }
    }
}

// The buttons of a card, or what you answered with them. Another ask of the same chat comes up in the same place.
@Composable
private fun Given(hub: Hub, id: String?, buttons: @Composable () -> Unit) = key(id) {
    val held = id?.let(hub.answers::of)
    if (held == null) {
        buttons()
    } else {
        Rests(Unit) { HeldLine(held, { hub.answers.undo(id) }, Modifier.noTaps(LocalRests.current)) }
    }
}

private fun askOf(card: Card?) = (card as? Card.Waits)?.need as? Need.Ask

private fun askId(card: Card) = ((card as? Card.Waits)?.need as? Need.Chat)?.chat?.asked?.id

@Composable
internal fun CardHead(title: String, line: String) = Column {
    Text(title, style = Type.headline, color = av.fg)
    if (line.isNotEmpty()) Text(line, style = Type.meta, color = av.fgMuted)
}

// change is what became of the draft after a line in the box, in place of where it is from.
@Composable
private fun ColumnScope.CardBody(card: Card, now: Long, readOnly: Boolean, reply: ReplyEdit?, change: String?) {
    val words = cardWords(card, now, readOnly, LocalMeetingTitles.current)
    CardHead(words.title, change ?: words.line)
    if (card is Card.Meeting) card.before.forEach { Step(it) }
    if (words.text != null) Text(words.text, style = Type.body, color = av.fg)
    val ask = askOf(card) ?: return
    if (reply != null && (ask.drafted || reply.editing)) ReplyWords(reply, ask.row)
}

private fun canPress(p: Press, reply: ReplyEdit?) =
    p == Press.Undo || reply == null || (!reply.busy && !(p == Press.Send && reply.blank))

@Composable
internal fun CardButtons(
    buttons: List<Press>,
    reply: ReplyEdit?,
    first: AskFirst? = null,
    onPress: (Press) -> Unit
) =
    CompositionLocalProvider(LocalSheetPadded provides true) {
        // The next card comes up under the finger that pressed the last one.
        Rests(Unit) {
            // A tap that a grey button does not take must not open the card either.
            ButtonRow(Modifier.noTaps(LocalRests.current)) {
                buttons.forEachIndexed { i, p ->
                    val label = first?.label.takeIf { p == Press.AskFirst } ?: p.label
                    Button(
                        label,
                        { onPress(p) },
                        Modifier.weight(if (label.length > SHORT_LABEL) LONG_WEIGHT else 1f),
                        variant = if (p == Press.Undo) ButtonVariant.Outlined else variantOf(i, buttons.size),
                        enabled = canPress(p, reply)
                    )
                }
            }
        }
    }
