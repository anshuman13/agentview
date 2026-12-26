package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.ROW_TITLE_LINES
import io.github.anshuman13.tilework.StateIcon
import io.github.anshuman13.tilework.Tokens
import no.pradhan.agentview.nativeapp.net.Continuation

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
