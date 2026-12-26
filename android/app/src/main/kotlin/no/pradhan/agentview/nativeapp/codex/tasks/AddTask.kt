package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Chip
import io.github.anshuman13.tilework.InlineField
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Tokens
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

private const val NEW_WORDS = "tasks.new"

// What is typed for a new task, the words in it that are no time, and the profile picked for it.
@Serializable
data class NewWords(val text: String = "", val off: String? = null, val side: String? = null)

// Kept until the task is added or the words are cleared, also when the app is closed.
class KeptWords(private val kv: KeyValue) {
    var words by mutableStateOf(kv.decodeOrKeep(NEW_WORDS, NewWords.serializer(), NewWords()))
        private set

    fun put(next: NewWords) {
        // Nothing that was chosen for the last words holds for the next ones.
        words = if (next.text.isBlank()) NewWords(next.text) else next
        val kept = words.takeIf { it.text.isNotBlank() }
        kv.put(NEW_WORDS, kept?.let { protocolJson.encodeToString(NewWords.serializer(), it) })
    }
}

// What was read from a new task's words. A tap on the time takes it off.
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReadChips(
    new: NewTask,
    now: Long,
    onOff: (String) -> Unit,
    modifier: Modifier = Modifier,
    side: @Composable () -> Unit
) = FlowRow(
    modifier,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    itemVerticalAlignment = Alignment.CenterVertically
) {
    val words = new.words
    if (words == null) {
        Chip(new.whenRead(now), null)
    } else {
        Chip(
            new.whenRead(now),
            { onOff(words) },
            trailingIcon = "close",
            trailingLabel = "Take off the time"
        )
    }
    side()
    new.more.forEach { Chip(it, null) }
}

@Composable
fun SideChip(profile: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) =
    Chip(profileLabel(profile), { onPick(if (profile == WORK) PERSONAL else WORK) }, modifier)

// One line becomes a task: "call the bank tomorrow 10" is due tomorrow at 10:00. profile is the one the page shows, and
// day the one of its page. onKeep: it was left with words in it.
@Composable
internal fun AddSheet(
    hub: Hub,
    profile: String?,
    meetings: List<HubRow>,
    now: Long,
    day: Long?,
    onDismiss: () -> Unit,
    onKeep: () -> Unit
) {
    val kept = hub.newWords
    val words = kept.words
    val new = remember(words, day, now) {
        parseNewTask(words.text, words.off, now).let { if (it.at == null) it.copy(at = day) else it }
    }
    val target = words.side ?: profile ?: remember(words.text, meetings) { sideOf(words.text, meetings, now) }
    val blank = words.text.isBlank()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val leave = {
        onDismiss()
        if (!blank) onKeep()
    }
    val add = {
        val row = if (blank) null else hub.codex.capture(new.text, "open", target, new.at, new.extra)
        if (row != null) {
            kept.put(NewWords())
            onDismiss()
            hub.notify(new.added(now)) { hub.codex.update(row, mapOf("deleted" to true)) }
        }
    }
    Sheet(leave, "") {
        Column(Modifier.imePadding(), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
            InlineField(
                words.text,
                { kept.put(words.copy(text = it)) },
                "What do you need to do?",
                Modifier.fillMaxWidth().focusRequester(focus),
                placeholder = "What do you need to do?",
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { add() }),
                singleLine = true
            )
            if (!blank) {
                ReadChips(new, now, { kept.put(words.copy(off = it)) }) {
                    SideChip(target) { kept.put(words.copy(side = it)) }
                }
            }
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)
            ) {
                Button("Cancel", leave, variant = ButtonVariant.Plain)
                Button("Add", { add() }, variant = ButtonVariant.Filled, enabled = !blank)
            }
        }
    }
}
