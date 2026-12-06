package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.dismissFinding
import no.pradhan.agentview.nativeapp.app.hub.reviewFindings
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.sessions.since
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.select

// Findings (web/src/ops/Findings.tsx): what /code-review reported, most severe first; a row opens the file on its line.
@Composable
fun Findings(hub: Hub, target: String, onOpen: ((Finding) -> Unit)? = null) {
    val cwd by hub.store.state.select { it.session?.cwd }
    val all by hub.findings.collectAsStateWithLifecycle()
    LaunchedEffect(target, cwd) { runCatching { hub.reviewFindings(target) }.onSuccess { hub.setFindings(target, it) } }
    val review = all[target] ?: return
    val showFixAll = review.findings.size > 1 && !hub.readOnly
    SectionHeader(
        "Findings",
        review.findings.size.toString(),
        action = if (review.at > 0 || showFixAll) {
            (
                {
                    if (review.at > 0) {
                        Text(
                            "Reviewed ${since(review.at)}",
                            style = Type.callout,
                            color = Color.Unspecified,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false)
                        )
                    }
                    if (showFixAll) {
                        Button("Fix all", {
                            hub.askChat(findingsFixPrompt(review.findings))
                        }, size = ButtonSize.Sm, variant = ButtonVariant.Plain)
                    }
                }
                )
        } else {
            null
        }
    )
    Group {
        if (review.findings.isEmpty()) EmptyState("No findings")
        review.findings.forEachIndexed { i, f ->
            if (i > 0) Hairline(lead = true)
            ListRow(
                f.summary,
                "${f.file}:${f.line}",
                lines = 3,
                leading = { StatusDot(if (f.verdict == "CONFIRMED") DotState.Bad else DotState.Warn) },
                trailing = if (hub.readOnly) {
                    null
                } else {
                    (
                        {
                            Button("Fix", { hub.askChat(findingFixPrompt(f)) }, size = ButtonSize.Sm)
                            MoreButton { close ->
                                MenuItem("Dismiss", "close", {
                                    close()
                                    hub.dismissFinding(target, f) { r -> if (r != null) hub.setFindings(target, r) }
                                })
                            }
                        }
                        )
                },
                onClick = onOpen?.let { { it(f) } },
            )
        }
    }
}
