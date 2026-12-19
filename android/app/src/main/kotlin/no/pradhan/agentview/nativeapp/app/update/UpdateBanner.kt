package no.pradhan.agentview.nativeapp.app.update

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// "Update ready" under the offline and restart banners; errors use the error colours.
@Composable
fun UpdateBanner(state: UpdateState, onTap: () -> Unit, modifier: Modifier = Modifier) {
    val text = bannerText(state) ?: return
    val error = state is UpdateState.WrongKey || state is UpdateState.Failed
    val fg = if (error) av.onErrContainer else av.onInfoContainer
    Row(
        modifier.fillMaxWidth().background(if (error) av.errContainer else av.infoContainer)
            .padding(start = Tokens.listPad, end = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            text,
            color = fg,
            style = Type.subheadline,
            modifier = Modifier.weight(1f).padding(vertical = Tokens.sp8)
        )
        bannerAction(state)?.let { Button(it, onTap, variant = ButtonVariant.Plain, size = ButtonSize.Sm) }
    }
}
