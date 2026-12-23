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
import no.pradhan.agentview.nativeapp.chat.composer.PhotoButton
import no.pradhan.agentview.nativeapp.chat.composer.appendWord
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceButton
import no.pradhan.agentview.nativeapp.codex.AskMode
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DEFAULT_RECIPES
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.SendTo
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.askIn
import no.pradhan.agentview.nativeapp.codex.askMode
import no.pradhan.agentview.nativeapp.codex.guessProfile
import no.pradhan.agentview.nativeapp.codex.matchRecipes
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.sendTo
import no.pradhan.agentview.nativeapp.codex.sheets.parseCapture
import no.pradhan.agentview.nativeapp.codex.showsStop
import no.pradhan.agentview.nativeapp.codex.tabAfter
import no.pradhan.agentview.nativeapp.codex.thread.ThreadOps
import no.pradhan.agentview.nativeapp.codex.thread.answersJob
import no.pradhan.agentview.nativeapp.codex.thread.jobTitle
import no.pradhan.agentview.nativeapp.codex.thread.nextPick
import no.pradhan.agentview.nativeapp.codex.thread.runningQuestion
import no.pradhan.agentview.nativeapp.codex.thread.waitingJob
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
    val mode = askMode(text, pickedMode)
    val ops = remember(hub) { ThreadOps(hub.codex) }
    val running = remember(st.thread, profile, st.reached) { runningQuestion(st.thread, profile, st.reached) }
    val job = rememberWaiting(st, profile, from)
    val to = goesTo(text, pickedMode, job)
    // A canned question or a photo is for Claude, whatever its words are.
    val fill = { t: String ->
        pickedMode = AskMode.Ask
        hub.setCodexDraft(t)
    }
    Column(modifier.aboveSnacks(hub.shell.snackFloor)) {
        if (!blank) {
            val hint = remember(text, to, now, job) { hintFor(text, to, now, job) }
            val asks = profile == null && to != SendTo.Answer
            AskChips(labelOf(to, mode), { pickedMode = nextPick(text, pickedMode, job) }, hint) {
                ProfileChip(target, asks) { picked = it }
            }
        }
        AskRecipes(text, fill)
        val stop = running?.takeIf { showsStop(text, to, true) }?.let { q -> { ops.stop(q) } }
        AskField(hub, text, to, boxHint(job, placeholder), fill, stop) {
            val sent = when (to) {
                SendTo.Task -> addTask(hub, ops, text, target, from)
                SendTo.Thread -> ops.ask(text.trim(), target)
                SendTo.Chat -> hub.askCodex(askIn(st, text.trim(), target), target)
                SendTo.Answer -> ops.answer(job, text)
            }
            if (sent) {
                hub.setCodexDraft("")
                tabAfter(to, from)?.let(onTab)
            }
        }
    }
}

// Under the thread the box answers a job that waits for you.
@Composable
private fun rememberWaiting(st: CodexState, profile: String?, from: Tab): HubRow? =
    remember(st.thread, profile, from) { waitingJob(st.thread, profile).takeIf { from == Tab.Codex } }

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
private fun ProfileChip(profile: String, shown: Boolean, onPick: (String) -> Unit) {
    if (!shown) return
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
    onPhoto: (String) -> Unit,
    onStop: (() -> Unit)?,
    onSend: () -> Unit
) {
    val uploading by hub.codexUploads.collectAsStateWithLifecycle()
    val ready = text.isNotBlank() && uploading == 0
    val dictation = remember { Dictation() }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalAlignment = Alignment.Bottom
    ) {
        PhotoButton(hub, { n -> hub.codexUploads.update { it + n } }) { mark ->
            onPhoto(appendWord(hub.codexDraft.value, "$mark "))
        }
        TextField(
            text,
            hub::setCodexDraft,
            Modifier.weight(1f),
            placeholder = if (uploading > 0) "Uploading image…" else placeholder,
            maxLines = MAX_LINES,
            pill = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { if (ready && onStop == null) onSend() })
        )
        VoiceButton({ spoken, final ->
            dictation.apply(text, text.length, spoken, final)?.let { hub.setCodexDraft(it.first) }
        }, { hub.notify(it) })
        SendButton(if (to == SendTo.Task) "Add task" else "Send", ready, onStop, onSend)
    }
}

@Composable
private fun SendButton(label: String, ready: Boolean, onStop: (() -> Unit)?, onSend: () -> Unit) =
    if (onStop != null) {
        IconBtn("debug-stop", "Stop", onStop, on = true)
    } else {
        IconBtn("send", label, onSend, enabled = ready, on = ready)
    }

private fun labelOf(to: SendTo, mode: AskMode) = if (to == SendTo.Answer) "Answer" else mode.label

private fun boxHint(job: HubRow?, placeholder: String) = if (job == null) placeholder else "Answer Mordin"

private fun goesTo(text: String, picked: AskMode?, job: HubRow?) =
    if (answersJob(text, picked, job)) SendTo.Answer else sendTo(text, askMode(text, picked))

private fun hintFor(text: String, to: SendTo, now: Long, job: HubRow?) = when (to) {
    SendTo.Answer -> job?.let { jobTitle(it) }.orEmpty()
    SendTo.Task -> parseCapture(text, null, false, now).hint(now)
    else -> ""
}

// Under the thread its card says it was added.
private fun addTask(hub: Hub, ops: ThreadOps, typed: String, profile: String, from: Tab): Boolean {
    val now = System.currentTimeMillis()
    val c = parseCapture(typed, null, false, now)
    val added = ops.addTask(c.text(), profile, c.at) ?: return false
    if (from != Tab.Codex) hub.notify("Task · ${c.line(now)}") { ops.undo(added) }
    return true
}
