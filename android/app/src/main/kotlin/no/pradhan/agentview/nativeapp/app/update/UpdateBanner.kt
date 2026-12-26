package no.pradhan.agentview.nativeapp.app.update

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette

@Composable
fun UpdateBanner(state: UpdateState, onTap: () -> Unit, modifier: Modifier = Modifier) {
    val text = bannerText(state) ?: return
    val error = state is UpdateState.WrongKey || state is UpdateState.Failed
    val fg = if (error) palette.onErrContainer else palette.onInfoContainer
    Row(
        modifier.fillMaxWidth().background(if (error) palette.errContainer else palette.infoContainer)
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
        bannerAction(state)?.let { Button(it, onTap, size = ButtonSize.Sm) }
    }
}
