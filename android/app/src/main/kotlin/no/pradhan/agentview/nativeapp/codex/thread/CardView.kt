package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.codex.AskFirst
import no.pradhan.agentview.nativeapp.codex.CANT_REACH
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.LocalMeetingTitles
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.ReplyDesk
import no.pradhan.agentview.nativeapp.codex.ReplyEdit
import no.pradhan.agentview.nativeapp.codex.ReplyWords
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.SendingText
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.overview.DayEntries
import no.pradhan.agentview.nativeapp.codex.overview.DayRowDoes
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.TODAY_ROUTE
import no.pradhan.agentview.nativeapp.codex.overview.focusOf
import no.pradhan.agentview.nativeapp.codex.overview.homeDayOf
import no.pradhan.agentview.nativeapp.codex.overview.isCalendar
import no.pradhan.agentview.nativeapp.codex.overview.isFault
import no.pradhan.agentview.nativeapp.codex.overview.laterTimes
import no.pradhan.agentview.nativeapp.codex.overview.laterTitle
import no.pradhan.agentview.nativeapp.codex.overview.taskKey
import no.pradhan.agentview.nativeapp.codex.rememberReply
import no.pradhan.agentview.nativeapp.codex.same.goesLine
import no.pradhan.agentview.nativeapp.codex.setup.button
import no.pradhan.agentview.nativeapp.codex.setup.rememberFix
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalRests
import no.pradhan.agentview.nativeapp.ui.LocalSheetPadded
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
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

// What Mordin says under the last message: the time, a sentence and its card, or that nothing needs you.
// It is away while a question waits for its answer, unless that could not be sent.
@Composable
internal fun MordinSays(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    last: Message?,
    does: CardDoes,
    trouble: Trouble
) {
    val connected by hub.connected.collectAsStateWithLifecycle()
    WhileStarted(connected) { if (connected) hub.setup.look() }
    var writing by rememberSaveable { mutableStateOf<String?>(null) }
    val joined = does.log.joined
    val said = does.log.said
    val desk = hub.replies
    val kept = writing ?: (desk.wait.held + desk.change.held).firstOrNull()?.let(::taskKey)
    val rows = rowsNow(hub, st)
    val around = aroundOf(hub, st, now, does.log, trouble)
    val front = remember(rows, profile, now / MINUTE_MS, joined, kept, said, around) {
        frontOf(rows, profile, now, joined, kept, said, around)
    }
    val waits = isAnswering(last, st, now)
    val card = front.takeIf { !waits || it is Card.Offline }
    if (askOf(card) == null) SideEffect { desk.change.open = null }
    if (waits && card == null) return
    val key = card?.key ?: QUIET
    val since = remember(key) { does.log.firstSeen(key, now) }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        JustDone(desk, last, card, st, profile, now, does)
        WhenLine(cardWhen(since, last?.at, now))
        if (card == null) {
            Quiet(st, profile, now, trouble.back(now), does)
        } else {
            Sentence(card, now, does)
            key(card.key) { WhatIsFirst(hub, card, now, does) { on -> writing = card.key.takeIf { on } } }
        }
    }
}

@Composable
internal fun rowsNow(hub: Hub, st: CodexState): CardRows {
    val live by hub.store.state.select { it.live }
    val sends = hub.replies.wait
    // A reply that went out is done before the sync says so.
    val items = st.items.filterNot { it.key in sends.leaving || sends.of(it.key) is Sending.Sent }
    // One you answered goes on once its Undo is over.
    val chats = live.filter { c -> c.asked?.id?.let(hub.answers::of) == null }
    return CardRows(chats, items, st.meetings, st.briefs)
}

// What fails or needs a new sign-in, with when it last worked.
@Composable
internal fun brokenNow(hub: Hub, st: CodexState): List<Card.Broken> {
    val rows = hub.setup.rows
    return remember(rows, st.scans) {
        val worked = st.scans.associate { "scan:${it.scan}" to it.ok }
        rows.filter(::isFault).map { Card.Broken(it, worked[it.id]) }
    }
}

private fun isAnswering(last: Message?, st: CodexState, now: Long) =
    last != null && !isSettled(last.row) && replyOf(last.row, st.reached, now) != Reply.NotSent

@Composable
private fun Sentence(card: Card, now: Long, does: CardDoes) {
    val say = sentenceOf(card, now, LocalMeetingTitles.current) ?: return
    SayText(say, { does.openCard(card) }.takeIf { card is Card.Waits || card is Card.Meeting || card is Card.Same })
}

// What is in the way now; trouble remembers it, to say when it is over.
@Composable
private fun aroundOf(hub: Hub, st: CodexState, now: Long, log: CardLog, trouble: Trouble): Around {
    val rows = hub.setup.rows
    val origin by hub.origin.collectAsStateWithLifecycle()
    val mac = remember(origin, st.error) { hub.knownMacs().firstOrNull { it.url == origin }?.name ?: "The Mac" }
    val full = st.full?.takeIf { it.until > now }
    val broken = brokenNow(hub, st)
    val refused = st.error != null && st.error != CANT_REACH
    val offline = if (st.error == null) null else Card.Offline(mac, st.lastSync, refused)
    val calendar = rows.any { isCalendar(it.id) }
    LaunchedEffect(offline != null, full?.accounts, calendar) {
        // Nothing is known before the first sync.
        if (st.loaded) trouble.see(offline != null, full?.accounts, calendar, mac, System.currentTimeMillis())
    }
    val (away, chosen) = log.away to log.chosen
    return remember(offline, full, broken, away, chosen) { Around(offline, full, broken, away, chosen) }
}

@Composable
private fun Quiet(st: CodexState, profile: String?, now: Long, back: String?, does: CardDoes) {
    val day = remember(st.items, st.meetings, profile, now / MINUTE_MS) {
        homeDayOf(st.items, st.meetings, profile, now)
    }
    SayText(quietLine(day, back))
    if (day.empty) return
    val open = { r: Row -> does.opens.open(if (r.table == "meetings") Opens.Meeting(r) else Opens.Task(r)) }
    RowBox {
        DayEntries(day.rows(), st, now, DayRowDoes(open, does.tasks))
        ItemRow(Press.Today.label, { does.opens.page(TODAY_ROUTE) }, RowLead.Blank, trailing = { Leads() })
    }
}

// What you did last, over the next card. A reply to several people that still waits keeps its Undo here.
@Composable
private fun JustDone(
    desk: ReplyDesk,
    last: Message?,
    card: Card?,
    st: CodexState,
    profile: String?,
    now: Long,
    does: CardDoes
) {
    desk.same.waiting().forEach { UndoLine(goesLine(it, desk.wait), { does.undoSame(desk.same, it) }) }
    val sent = sentShown(desk.wait.sent, last, profile)
    val added = addedShown(does.log.added, last, now)
    val line = doneShown(desk.last.line, last, card, now)
    val newest = listOfNotNull(sent?.at, added?.at, line?.at).maxOrNull()
    when {
        line != null && line.at == newest -> DoneView(line, desk.last::takeBack)
        sent != null && sent.at == newest -> SentView(sent, does.opens::open)
        added != null -> AddedView(added, st, profile, does)
    }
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

// More of a message is read where it came from, which a tap opens.
private const val SAY_LINES = 6

// Mordin's own words.
@Composable
internal fun SayText(text: String, onClick: (() -> Unit)? = null) = Text(
    text,
    Modifier.fillMaxWidth().then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick))
        .padding(end = Tokens.sp12),
    style = Type.body,
    color = av.fg,
    maxLines = if (onClick == null) Int.MAX_VALUE else SAY_LINES,
    overflow = TextOverflow.Ellipsis
)

// Its buttons stand under the card.
@Composable
private fun CardView(hub: Hub, card: Card, now: Long, does: CardDoes, onWriting: (Boolean) -> Unit) {
    val ask = askOf(card)
    val reply = ask?.let { rememberReply(hub, it.row) }
    val editing = reply?.editing == true
    if (ask != null && reply != null) DraftForBox(hub, ask, reply)
    val changed by rememberUpdatedState(onWriting)
    LaunchedEffect(editing) { changed(editing) }
    val sending = reply?.sending
    val hasReply = ask?.drafted == true || editing || sending != null
    if (ask == null || hasReply || focusOf(ask.row)?.ask != null) CardPanel(hub, card, now, reply, does)
    val first = ask?.let { reply?.toAsk(it.row) }
    val buttons = sending?.let(::sendingButtons) ?: buttonsOf(card, hub.readOnly, editing, first != null)
    if (card is Card.Broken) BrokenButtons(hub, card, buttons, does) else MostButtons(card, buttons, reply, first, does)
}

// Text in the box changes the draft that is shown.
@Composable
private fun DraftForBox(hub: Hub, ask: Need.Ask, reply: ReplyEdit) {
    val open = OpenDraft(ask.row, reply).takeIf { ask.drafted && reply.text(ask.row).isNotBlank() }
    SideEffect { hub.replies.change.open = open.takeIf { reply.sending != Sending.Posts } }
}

// A tap on the card opens what it is about.
@Composable
private fun CardPanel(hub: Hub, card: Card, now: Long, reply: ReplyEdit?, does: CardDoes) {
    val words = cardWords(card, now, hub.readOnly, LocalMeetingTitles.current) ?: return
    val ask = askOf(card)
    val sending = reply?.sending
    val tap = if (reply?.editing == true) Modifier else Modifier.clickable { does.openCard(card) }
    Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).then(tap)) {
        if (ask != null && sending != null) {
            SendingText(sending, ask.row, reply.asking)
        } else {
            CardBody(card, words, reply, ask?.let { hub.replies.change.line(it.row) })
        }
    }
}

@Composable
private fun MostButtons(card: Card, all: List<Press>, reply: ReplyEdit?, first: AskFirst?, does: CardDoes) {
    var later by rememberSaveable { mutableStateOf(false) }
    val needed = neededBy(card)
    // Too close to the time the answer is needed there is no later.
    val waits = laterTimes(System.currentTimeMillis(), needed?.second).isNotEmpty()
    val buttons = if (waits) all else all - Press.Later
    if (buttons.isNotEmpty()) {
        // Another ask of the same chat comes up in the same place.
        key(askId(card)) {
            CardButtons(buttons, reply, labelsOf(card, first)) {
                if (it == Press.Later) later = true else does.press(it, card, reply)
            }
        }
    }
    if (later) LaterSheet({ later = false }, needed) { does.putOff(card, it) }
}

// Its button does what the same row in Status does.
@Composable
private fun BrokenButtons(hub: Hub, card: Card.Broken, buttons: List<Press>, does: CardDoes) {
    val setup = hub.setup
    val fix = card.row.button?.let { rememberFix(hub, card.row, it) }
    var later by rememberSaveable { mutableStateOf(false) }
    val why = setup.failed?.takeIf { it.first == card.row.id }?.second
    if (why != null) Text(why, style = Type.meta, color = av.err)
    CardButtons(buttons, null, labelsOf(card), setup.busy == card.row.id) {
        if (it == Press.Later) later = true else fix?.invoke()
    }
    if (later) LaterSheet({ later = false }) { does.putOff(card, it) }
}

@Composable
private fun LaterSheet(
    onDismiss: () -> Unit,
    needed: Pair<String, Long>? = null,
    onPick: (Long) -> Unit
) {
    val now = remember { System.currentTimeMillis() }
    Sheet(onDismiss, laterTitle(needed?.first.orEmpty(), needed?.second, now), padded = false) {
        LaterRows(laterTimes(now, needed?.second), onDismiss, onPick)
    }
}

@Composable
private fun LaterRows(times: List<Pair<String, Long>>, onDismiss: () -> Unit, onPick: (Long) -> Unit) {
    times.forEach { (label, at) ->
        ListRow(label, trailing = { Text(clock(at), style = Type.body, color = av.fgMuted) }, onClick = {
            onDismiss()
            onPick(at)
        })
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
private fun ColumnScope.CardBody(card: Card, words: CardWords, reply: ReplyEdit?, change: String?) {
    CardHead(words.title, change ?: words.line)
    if (card is Card.Meeting) card.before.forEach { Step(it) }
    if (words.text != null) Text(words.text, style = Type.body, color = av.fg)
    val ask = askOf(card) ?: return
    if (reply == null || !(ask.drafted || reply.editing)) return
    if (words.reply != null) Text(words.reply, style = Type.meta, color = av.fgMuted)
    ReplyWords(reply, ask.row)
}

private fun canPress(p: Press, reply: ReplyEdit?) =
    p == Press.Undo || reply == null || (!reply.busy && !(p == Press.Send && reply.blank))

// Retry stands alone under its sentence, as wide as its text.
private fun RowScope.widthOf(p: Press, label: String) = when {
    p == Press.Retry -> Modifier
    label.length > SHORT_LABEL -> Modifier.weight(LONG_WEIGHT)
    else -> Modifier.weight(1f)
}

@Composable
internal fun CardButtons(
    buttons: List<Press>,
    reply: ReplyEdit?,
    labels: Map<Press, String> = emptyMap(),
    working: Boolean = false,
    onPress: (Press) -> Unit
) =
    CompositionLocalProvider(LocalSheetPadded provides true) {
        // The next card comes up under the finger that pressed the last one.
        Rests(Unit) {
            // A tap that a grey button does not take must not open the card either.
            ButtonRow(Modifier.noTaps(LocalRests.current)) {
                buttons.forEachIndexed { i, p ->
                    val works = working && p == Press.Fix
                    val label = if (works) "Working" else labels[p] ?: p.label
                    Button(
                        label,
                        { onPress(p) },
                        widthOf(p, label),
                        variant = variantOf(p, i, buttons.size),
                        enabled = !works && canPress(p, reply)
                    )
                }
            }
        }
    }
