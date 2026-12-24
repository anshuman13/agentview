package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// The name of a list on the page of a task or a project, with its plus.
@Composable
internal fun ListHead(label: String, add: String, onAdd: (() -> Unit)?) = Row(
    Modifier.fillMaxWidth().padding(start = Tokens.listPad, top = Tokens.sp12, end = Tokens.sp2)
        .heightIn(min = Tokens.touch),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(label, Modifier.semantics { heading() }, style = Type.subheadline, color = av.fgMuted)
    Box(Modifier.weight(1f))
    if (onAdd != null) IconBtn("add", add, onAdd, tint = av.fg)
}

// The subtasks on the page of their task.
@Composable
internal fun Subtasks(hub: Hub, card: ItemRow, rows: BoardRows, act: BoardActions, onOpen: (ItemRow) -> Unit) {
    var naming by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf<String?>(null) }
    val under = rows.subtasks(card)
    if (hub.readOnly && under.isEmpty()) return
    Column {
        val add = { naming = true }
        ListHead("Subtasks", "New subtask", add.takeUnless { hub.readOnly })
        under.forEach { row ->
            val move = { moving = row.key }
            BoardRow(row, row.column ?: Column.Unrefined, null, move.takeUnless { hub.readOnly }, { onOpen(row) })
        }
    }
    if (naming) {
        TextDialog("New subtask", "", "Add", { name ->
            naming = false
            act.addSubtask(card, name, rows)
        }, { naming = false })
    }
    under.firstOrNull { it.key == moving }?.let { row ->
        StatusSheet(row.column, { act.move(row, it) }) { moving = null }
    }
}
