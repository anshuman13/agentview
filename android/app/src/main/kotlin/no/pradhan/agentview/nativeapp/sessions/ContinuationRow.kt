package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.Continuation
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.StateIcon
import no.pradhan.agentview.nativeapp.ui.Tokens

// A chat typed in after a build.
@Composable
fun ContinuationRow(c: Continuation, onClick: () -> Unit, modifier: Modifier = Modifier) = ListRow(
    c.title,
    leading = { StateIcon(null) },
    leadMin = Tokens.sp4,
    trailing = { RowAge(c.lastActive) },
    modifier = modifier,
    clamp = ROW_TITLE_LINES,
    onClick = onClick,
)
