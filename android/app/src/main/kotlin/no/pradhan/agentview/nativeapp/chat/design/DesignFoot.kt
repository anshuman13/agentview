package no.pradhan.agentview.nativeapp.chat.design

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.ScreenVersion
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.sendAct
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import java.util.UUID

// Under a version: Approve or what comes next, and the box for changes while the design waits.
@Composable
internal fun DesignFoot(
    hub: Hub,
    facts: DesignFacts,
    screen: DesignScreen,
    version: DesignVersion?,
    book: NoteBook,
    onApprove: () -> Unit
) {
    val takes = version != null && takesAnswers(facts.design, facts.run, facts.running)
    Column(
        Modifier.aboveSnacks(hub.shell.snackFloor).fillMaxWidth().padding(vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Hairline()
        if (isStuck(facts.design, facts.run)) Stuck(hub, facts)
        val inset = Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad)
        if (version != null && canApprove(facts.design, screen, version, facts.building)) {
            ApproveButton(hub, facts, screen, version, onApprove, inset)
        } else {
            Text(
                designFoot(facts.design, facts.building, screen),
                inset,
                style = Type.footnote,
                color = av.fgMuted
            )
        }
        if (version != null && takes) VersionBox(hub, facts, versionAt(screen, version), book)
    }
}

@Composable
private fun ApproveButton(
    hub: Hub,
    facts: DesignFacts,
    screen: DesignScreen,
    version: DesignVersion,
    onApprove: () -> Unit,
    modifier: Modifier = Modifier
) = Button(
    "Approve ${screen.name}",
    { hub.approveDesign(facts.chat, versionAt(screen, version)) { ok -> if (ok) onApprove() } },
    modifier,
    variant = ButtonVariant.Filled,
    enabled = !hub.readOnly,
    fill = true
)

@Composable
internal fun Stuck(hub: Hub, facts: DesignFacts) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(facts.run.why.ifEmpty { "Paused" }, Modifier.weight(1f), style = Type.subheadline)
    TryAgain(hub, facts)
}

private const val BOX_LINES = 5

// It may be sent empty when notes are pinned.
@Composable
private fun VersionBox(
    hub: Hub,
    facts: DesignFacts,
    at: ScreenVersion,
    book: NoteBook
) {
    val notes = book.notes
    var text by rememberSaveable(facts.run.id) { mutableStateOf("") }
    var sending by remember(at) { mutableStateOf(false) }
    val canSend = !hub.readOnly && !sending && (text.isNotBlank() || notes.isNotEmpty())
    Column(Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp4)) {
        if (notes.isNotEmpty()) NotesToSend(at, book)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
            TextField(
                text,
                { text = it },
                Modifier.weight(1f),
                placeholder = "Say what to change",
                maxLines = BOX_LINES
            )
            SendCircle("Send", canSend, {
                sending = true
                hub.sendVersion(facts, at, text.trim(), notes) { sent ->
                    sending = false
                    if (sent) text = ""
                }
            }) { AvIcon("arrow-up", null, Tokens.iconLg, tint = if (canSend) av.bg else av.fgMuted) }
        }
    }
}

// The notes that go with the next message, in a list where each can be changed.
@Composable
internal fun NotesToSend(at: ScreenVersion, book: NoteBook) {
    var listing by remember(at) { mutableStateOf(false) }
    Button(
        "${plural(book.notes.size, "note")} to send",
        { listing = true },
        size = ButtonSize.Sm
    )
    if (listing) {
        NoteList(book.notes, { i ->
            listing = false
            book.open(i)
        }) { listing = false }
    }
}

// "Approve ..." and commands go as typed, since the server reads them; anything else is about the version on show.
private fun Hub.sendVersion(
    facts: DesignFacts,
    at: ScreenVersion,
    text: String,
    notes: List<DesignNote>,
    done: (Boolean) -> Unit
) {
    if (asksForVersion(text)) {
        answer(facts, sendAct(at, text, notes), done)
    } else {
        post(promptCmd(text, facts.running, UUID.randomUUID().toString()), facts.chat, done = done)
    }
}
