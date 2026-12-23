package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.codex.Sending
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.joined
import no.pradhan.agentview.nativeapp.codex.sendingLine
import no.pradhan.agentview.nativeapp.codex.sendingTitle
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The reply that went out last keeps its place over the next card until something newer is said.
fun sentShown(sent: Sending.Sent?, last: Message?, profile: String?): Sending.Sent? = sent?.takeIf {
    (profile == null || it.row.profile == profile) && (last == null || last.at <= it.at)
}

// "14:02 · Open in Slack".
fun sentLine(sent: Sending.Sent) =
    joined(sendingLine(sent), safeHref(sent.url)?.let { "Open in ${sourceLink(sent.row).label}" })

@Composable
internal fun SentView(sent: Sending.Sent, onOpen: (Opens) -> Unit) {
    val link = safeHref(sent.url)
    val tap = if (link == null) Modifier else Modifier.clickable { onOpen(Opens.Link(link)) }
    Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).then(tap)) {
        Column {
            Text(sendingTitle(sent, sent.row), style = Type.headline, color = av.fg)
            Text(sentLine(sent), style = Type.meta, color = av.fgMuted)
        }
    }
}
