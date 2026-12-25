package no.pradhan.agentview.nativeapp.codex.overview

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.update
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.openAsk
import no.pradhan.agentview.nativeapp.chat.composer.PhotoButton
import no.pradhan.agentview.nativeapp.chat.composer.appendWord
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceButton
import no.pradhan.agentview.nativeapp.codex.AskMode
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.SendTo
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.askMode
import no.pradhan.agentview.nativeapp.codex.guessProfile
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.sendTo
import no.pradhan.agentview.nativeapp.codex.sheets.parseCapture
import no.pradhan.agentview.nativeapp.codex.showsStop
import no.pradhan.agentview.nativeapp.codex.tabAfter
import no.pradhan.agentview.nativeapp.codex.thread.OpenDraft
import no.pradhan.agentview.nativeapp.codex.thread.ThreadOps
import no.pradhan.agentview.nativeapp.codex.thread.answersJob
import no.pradhan.agentview.nativeapp.codex.thread.changesDraft
import no.pradhan.agentview.nativeapp.codex.thread.jobTitle
import no.pradhan.agentview.nativeapp.codex.thread.nextPick
import no.pradhan.agentview.nativeapp.codex.thread.runningQuestion
import no.pradhan.agentview.nativeapp.codex.thread.waitingJob
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipTone
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

private const val MAX_LINES = 4

// The box under the thread and Tasks: a task, read as Add task reads it, or a question for the thread. from is the tab
// it stands on, and onTab goes to the one a question is answered on.
@Composable
fun AskBar(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    from: Tab,
    onTab: (Tab) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "Add a task or ask"
) {
    val text by hub.codexDraft.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var pickedMode by rememberSaveable { mutableStateOf<AskMode?>(null) }
    val blank = text.isBlank()
    LaunchedEffect(blank) {
        if (blank) {
            picked = null
            pickedMode = null
        }
    }
    val target = profile ?: picked ?: remember(text, st.meetings) { guessProfile(text, st.meetings, hub.codexProfile) }
    val ops = remember(hub) { ThreadOps(hub.codex) }
    val running = remember(st.thread, profile, st.reached) { runningQuestion(st.thread, profile, st.reached) }
    val box = rememberBox(hub, st, text, pickedMode, profile, from)
    // A canned question is for Claude, whatever its words are.
    val fill = { t: String ->
        pickedMode = AskMode.Ask
        hub.setCodexDraft(t)
    }
    val send = { way: SendTo -> Sender(hub, st, ops, target, from).send(box, way) }
    val usual = { if (send(box.to)) tabAfter(box.to, from)?.let(onTab) }
    Column(modifier.aboveSnacks(hub.shell.snackFloor)) {
        if (!blank) {
            val hint = remember(box, now) { box.hint(now) }
            AskChips(box.chip, { pickedMode = box.next }, hint) {
                if (profile == null && box.to != SendTo.Answer) ProfileChip(target) { picked = it }
            }
        }
        AskRecipes(text, fill)
        NotSent(hub, text, usual)
        if (box.changes != null) {
            AskField(hub, text, box.to, placeholder, null, changeDraft(hub, box.changes, text, send))
        } else {
            AskField(hub, text, box.to, box.placeholder(placeholder), stopOf(ops, running, box), usual)
        }
    }
}

// What the box does with its text. A job that waits for an answer goes before the open draft, and only the box under
// the thread answers or changes either.
private data class Box(val text: String, val picked: AskMode?, val job: HubRow?, val draft: OpenDraft?) {
    private val mode = askMode(text, picked)
    private val answers = answersJob(picked, job)
    val to = if (answers) SendTo.Answer else sendTo(text, mode)
    val changes = draft?.takeIf { changesDraft(text, picked, true) }
    val chip = when {
        answers -> "Answer to Mordin"
        changes != null -> "Change draft"
        job != null && mode == AskMode.Ask -> "Ask something new"
        else -> mode.label
    }
    val next get() = if (job != null) nextPick(text, picked, job) else nextPick(text, picked, draft != null)

    fun placeholder(usual: String) = if (job == null) usual else "Answer Mordin"

    fun hint(now: Long) = when {
        answers -> job?.let { jobTitle(it) }.orEmpty()
        changes == null && to == SendTo.Task -> parseCapture(text, null, false, now).hint(now)
        else -> ""
    }
}

@Composable
private fun rememberBox(
    hub: Hub,
    st: CodexState,
    text: String,
    picked: AskMode?,
    profile: String?,
    from: Tab
): Box {
    if (from != Tab.Codex) return Box(text, picked, null, null)
    val job = remember(st.thread, profile) { waitingJob(st.thread, profile) }
    return Box(text, picked, job, if (job == null) hub.replies.change.openFor(profile) else null)
}

private fun stopOf(ops: ThreadOps, running: HubRow?, box: Box): (() -> Unit)? =
    running?.takeIf { showsStop(box.text, box.to, true) }?.let { q -> { ops.stop(q) } }

// Sends what is in the box, for the tab it stands on.
private class Sender(val hub: Hub, val st: CodexState, val ops: ThreadOps, val profile: String, val from: Tab) {
    // False when it was not saved, or a photo goes first; the text then stays in the box.
    fun send(box: Box, to: SendTo): Boolean {
        val text = box.text
        if (hasPhoto(text)) {
            hub.sendWithPhotos(text, to) { words -> withPhoto(box, to, words) }
            return false
        }
        val sent = when (to) {
            SendTo.Task -> addTask(hub, ops, text, profile, from)
            SendTo.Thread -> ops.ask(text.trim(), profile)
            SendTo.Chat -> hub.askCodex(question(text), profile)
            SendTo.Answer -> ops.answer(box.job, text)
        }
        if (sent) clearBox(hub, text)
        return sent
    }

    private fun question(text: String) = askIn(st, text.trim(), profile)

    // The words of a text whose photo has arrived. Why not when they did not go.
    private suspend fun withPhoto(box: Box, to: SendTo, words: String): String? = when (to) {
        SendTo.Task -> "It could not be saved".takeUnless { addTask(hub, ops, words, profile, from) }
        SendTo.Answer -> "Mordin no longer waits for this answer".takeUnless { ops.answer(box.job, words) }
        SendTo.Chat, SendTo.Thread ->
            "The Ask chat did not open".takeUnless { hub.openAsk(question(words), profile) }
    }
}

// Null while the draft is being changed or goes out. send takes a text that was not about the draft its usual way.
private fun changeDraft(hub: Hub, draft: OpenDraft, text: String, send: (SendTo) -> Boolean): (() -> Unit)? {
    if (draft.reply.busy) return null
    return {
        hub.replies.change.write(draft, text.trim()) { way -> if (way == null) clearBox(hub, text) else send(way) }
    }
}

@Composable
private fun NotSent(hub: Hub, text: String, onRetry: () -> Unit) {
    val send by hub.askSend.collectAsStateWithLifecycle()
    val why = send.failed?.takeIf { send.text == text } ?: return
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("Not sent: $why", Modifier.weight(1f), style = Type.subheadline, color = av.err)
        Button("Retry", onRetry, size = ButtonSize.Sm)
    }
}

// Changing a draft takes a while, so what was typed since stays.
private fun clearBox(hub: Hub, sent: String) {
    if (hub.codexDraft.value == sent) hub.setCodexDraft("")
}

@Composable
private fun AskChips(label: String, onMode: () -> Unit, hint: String, profile: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Chip(label, onMode)
        profile()
        if (hint.isNotEmpty()) Text(hint, Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
    }
}

@Composable
private fun ProfileChip(profile: String, onPick: (String) -> Unit) {
    val work = profile == WORK
    Chip(
        profileLabel(profile),
        { onPick(if (work) PERSONAL else WORK) },
        tone = if (work) ChipTone.Work else ChipTone.Personal
    )
}

@Composable
private fun AskRecipes(text: String, onPick: (String) -> Unit) {
    val recipes = remember(text) { matchRecipes(DEFAULT_RECIPES, text) }
    if (recipes.isEmpty()) return
    Group {
        recipes.forEachIndexed { i, r ->
            if (i > 0) Hairline()
            ListRow(r.title, onClick = { onPick(r.text) })
        }
    }
}

@Composable
private fun AskField(
    hub: Hub,
    text: String,
    to: SendTo,
    placeholder: String,
    onStop: (() -> Unit)?,
    onSend: (() -> Unit)?
) {
    val uploading by hub.codexUploads.collectAsStateWithLifecycle()
    val sending by hub.askSend.collectAsStateWithLifecycle()
    val ready = text.isNotBlank() && uploading == 0 && !sending.busy && onSend != null
    val dictation = remember { Dictation() }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalAlignment = Alignment.Bottom
    ) {
        PhotoButton(hub, { n -> hub.codexUploads.update { it + n } }, hub::keepAskPhoto) { mark ->
            hub.setCodexDraft(appendWord(hub.codexDraft.value, "$mark "))
        }
        TextField(
            text,
            hub::setCodexDraft,
            Modifier.weight(1f),
            placeholder = if (uploading > 0) "Adding the photo…" else placeholder,
            maxLines = MAX_LINES,
            pill = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { if (ready && onStop == null) onSend?.invoke() })
        )
        VoiceButton({ spoken, final ->
            dictation.apply(text, text.length, spoken, final)?.let { hub.setCodexDraft(it.first) }
        }, { hub.notify(it) })
        SendButton(if (to == SendTo.Task) "Add task" else "Send", ready, onStop) { onSend?.invoke() }
    }
}

@Composable
private fun SendButton(label: String, ready: Boolean, onStop: (() -> Unit)?, onSend: () -> Unit) =
    if (onStop != null) {
        IconBtn("debug-stop", "Stop", onStop, on = true)
    } else {
        IconBtn("send", label, onSend, enabled = ready, on = ready)
    }

// Under the thread its card says it was added.
private fun addTask(hub: Hub, ops: ThreadOps, typed: String, profile: String, from: Tab): Boolean {
    val now = System.currentTimeMillis()
    val c = parseCapture(typed, null, false, now)
    val added = ops.addTask(c.text(), profile, c.at) ?: return false
    if (from != Tab.Codex) hub.notify("Task · ${c.line(now)}") { ops.undo(added) }
    return true
}
