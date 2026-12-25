package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deny
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.workspace.CommentSheet

// The plan of a chat and the comments on it, which are kept until they are sent.
private class PlanNotes(private val p: Pending.Permission, private val hub: Hub) {
    val parts = planParagraphs(p.input.s("plan"))
    var said by mutableStateOf(hub.keptReplies.get(p, parts.size).replies.map { it.typed })
        private set
    val count get() = said.count { it.isNotBlank() }

    fun write(at: Int, text: String) {
        said = said.toMutableList().also { it[at] = text.trim() }
        hub.keptReplies.set(p, Half(0, said.map { Reply(typed = it) }))
    }

    fun start() = hub.permission(p.id, true, done = ::forget)

    // Goes on planning, with the comments when there are any.
    fun keep(chat: String?) =
        hub.deny(p.id, chat, planFeedback(parts, said.withIndex().associate { it.index to it.value }), ::forget)

    private fun forget(sent: Boolean) {
        if (sent) hub.keptReplies.forget(p)
    }
}

// A short plan stands in the card, a long one is read on its page.
@Composable
internal fun PlanAsk(p: Pending.Permission, hub: Hub) {
    val card = LocalCardChat.current
    val plan = p.input.s("plan")
    val notes = remember(p.id, p.input) { PlanNotes(p, hub) }
    var reading by remember(p.id) { mutableStateOf(false) }
    val page = remember(plan) { longPlan(plan) }
    AskCard(p.title, trailing = { MoreWays(p, hub) {} }) {
        if (page) {
            Text(
                planLine(plan),
                style = Type.subheadline,
                color = av.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        } else {
            if (plan.isNotBlank()) Markdown(plan)
            if (p.detail.isNotEmpty()) Desc(p.detail)
        }
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            when {
                !page -> Primary("Start") { hub.permission(p.id, true, chat = card?.id) }
                card != null -> Primary("Open", card.open)
                else -> Primary("Read the plan") { reading = true }
            }
            Secondary("Keep planning") { notes.keep(card?.id) }
        }
    }
    if (reading) PlanPage(notes, chatName(hub)) { reading = false }
}

@Composable
private fun PlanPage(notes: PlanNotes, chat: String, onClose: () -> Unit) {
    var editing by remember { mutableStateOf<Int?>(null) }
    ReadPage("Plan", chat, onClose, foot = { at ->
        PlanFoot(notes, at, onComment = { editing = at.top().coerceIn(notes.parts.indices) }, onClose)
        editing?.let { i ->
            CommentSheet(
                "Comment on the plan",
                planQuote(notes.parts[i]),
                onSend = { notes.write(i, it) },
                onDismiss = { editing = null },
                initial = notes.said[i],
                sendLabel = "Add comment",
                onRemove = { notes.write(i, "") }.takeIf { notes.said[i].isNotEmpty() }
            )
        }
    }) {
        itemsIndexed(notes.parts) { i, text ->
            Column(
                Modifier.fillMaxWidth().clickable { editing = i }.padding(vertical = Tokens.sp4),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                Markdown(text)
                notes.said[i].takeIf { it.isNotEmpty() }?.let { Said(it) }
            }
        }
    }
}

@Composable
private fun Said(text: String) = Row(Modifier.height(IntrinsicSize.Min)) {
    Box(Modifier.width(Tokens.bar).fillMaxHeight().background(av.borderStrong))
    Text(text, Modifier.padding(start = Tokens.sp6), style = Type.subheadline)
}

@Composable
private fun PlanFoot(notes: PlanNotes, at: ReadFoot, onComment: () -> Unit, onClose: () -> Unit) {
    val keep = {
        onClose()
        notes.keep(null)
    }
    when {
        notes.count > 0 -> ButtonRow { Primary("Send and keep planning", keep) }
        !at.ended -> ButtonRow {
            Button("Comment", onComment, Modifier.weight(1f), size = ButtonSize.Lg, fill = true)
            Box(Modifier.weight(1f)) { Primary("Go to the end", at.toEnd) }
        }
        else -> Column(Modifier.padding(horizontal = Tokens.listPad)) {
            EndButton("Start") {
                onClose()
                notes.start()
            }
            Button("Keep planning", keep, variant = ButtonVariant.Plain, size = ButtonSize.Lg, fill = true)
        }
    }
}
