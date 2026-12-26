package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.chatOf
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.shortDate
import no.pradhan.agentview.nativeapp.codex.wiki.ungivenPreferences
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageFrame
import no.pradhan.agentview.nativeapp.ui.PageSheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// One memory: its whole text, when and where it was saved, and what to do with it.
@Composable
internal fun MemoryItemPage(f: Row, facts: List<Row>, act: MemoryActs, now: Long, onClose: () -> Unit) {
    val left = remember(facts, f.key) { f.key in ungivenPreferences(facts) }
    PageSheet(onClose) {
        PageFrame(
            onClose,
            end = { MoreButton { MemoryMenu(f, act, now, it, onClose) } },
            buttons = { if (!act.readOnly) MemoryButtons(f, act, now, onClose) }
        ) {
            Text(
                f.str("text").orEmpty(),
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
                    .semantics { heading() },
                style = Type.title,
                color = av.fg
            )
            f.long("at")?.takeIf { it > 0 }?.let { FactRow("Saved", shortDate(it, now)) }
            sourceName(f)?.let { name ->
                val chat = chatOf(f)?.let { id ->
                    {
                        onClose()
                        act.onChat(id)
                    }
                }
                FactRow("From", name, leads = chat != null, onClick = chat)
            }
            contestOf(f)?.let { c ->
                FactRow("Contested by", c.by)
                if (c.note.isNotEmpty()) MemoryNote(c.note)
            }
            if (left) FactRow("New chats", "Do not get it")
        }
    }
}

@Composable
private fun MemoryNote(text: String) =
    Text(text, Modifier.padding(horizontal = Tokens.listPad), style = Type.subheadline, color = av.fgMuted)

@Composable
private fun RowScope.MemoryButtons(f: Row, act: MemoryActs, now: Long, onClose: () -> Unit) {
    val ops = act.ops

    @Composable fun Act(text: String, run: () -> Unit) = Button(text, {
        onClose()
        run()
    }, Modifier.weight(1f))
    if (isRetired(f)) return Act("Restore") { ops.restore(f) }
    if (showsUndo(f, now)) Act("Undo") { ops.undoSaved(f) } else Act("Retire") { ops.retire(f) }
    Act("Edit") { act.onEdit(f) }
}
