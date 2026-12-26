package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette

// Running text under a heading or a picture.
@Composable
internal fun PageText(text: String, style: TextStyle = Type.body, color: Color = palette.fg) = Text(
    text,
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
    style = style,
    color = color
)
