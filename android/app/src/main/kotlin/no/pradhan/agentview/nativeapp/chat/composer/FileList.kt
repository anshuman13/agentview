package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette

// The files of a box over its words: three rows at most, and All files opens the rest.
@Composable
internal fun FileList(box: BoxFiles, key: String, files: List<FileRow>, modifier: Modifier = Modifier) {
    var all by remember { mutableStateOf(false) }
    if (files.isEmpty()) {
        SideEffect { all = false }
        return
    }
    val holds = holds(files)
    Column(modifier.fillMaxWidth()) {
        inBox(files).forEach { FileLine(box, key, it, holds, palette.fgMuted) }
        moreFiles(files)?.let { (label, state) ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable(role = Role.Button) { all = true },
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(label, Modifier.weight(1f), style = Type.body, color = palette.fgMuted)
                Text(state, style = Type.meta, color = palette.fgMuted)
            }
        }
    }
    if (all) AllFiles(box, key, files, holds) { all = false }
}

@Composable
private fun AllFiles(box: BoxFiles, key: String, files: List<FileRow>, holds: Boolean, onClose: () -> Unit) = Sheet(
    onClose,
    if (files.size == 1) "1 file" else "${files.size} files",
    action = {
        Button("Remove all", { box.removeAll(key) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
    }
) {
    files.forEach { FileLine(box, key, it, holds, palette.fg) }
    Button("Done", onClose, Modifier.padding(top = Tokens.sp6), ButtonVariant.Filled, fill = true)
}

// The name is quieter over the words of a message than in the list of all files.
@Composable
private fun FileLine(box: BoxFiles, key: String, f: FileRow, holds: Boolean, nameColor: Color) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    TileworkIcon(if (f.image) "file-media" else "file", null, Tokens.icon, tint = palette.fgMuted)
    OneLine(f.name, Modifier.weight(1f), color = nameColor)
    val wrong = f.state == FileState.Failed || f.state == FileState.Large
    Text(says(f.state, holds), style = Type.meta, color = if (wrong) palette.err else palette.fgMuted)
    if (f.state == FileState.Failed && f.id != null) {
        Row(
            Modifier.heightIn(min = Tokens.touch).clickable(role = Role.Button) { box.retry(f.id) },
            verticalAlignment = Alignment.CenterVertically
        ) { Text("Retry", style = Type.meta, color = palette.fg) }
    }
    IconBtn("close", "Remove ${f.name}", { box.remove(key, f) }, iconSize = Tokens.iconSm)
}
