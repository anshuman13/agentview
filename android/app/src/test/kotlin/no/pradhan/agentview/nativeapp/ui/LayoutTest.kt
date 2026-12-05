package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Test

// Type styles need Android fonts; LayoutScreenshotTest covers every role and tone visually.
class LayoutTest {
    @Test fun gapsReadTheSpaceTokens() {
        assertEquals(0.dp, Gap.S0.dp)
        assertEquals(Tokens.sp4, Gap.S4.dp)
        assertEquals(Tokens.sp6, Gap.S6.dp)
        assertEquals(Tokens.sp24, Gap.S24.dp)
        assertEquals(14, Gap.entries.size)
    }

    @Test fun tonesPickColourRoles() {
        val c = DarkColors
        assertEquals(c.fg, textColor(TextRole.Body, TextTone.Default, c))
        assertEquals(c.fgMuted, textColor(TextRole.Meta, TextTone.Default, c))
        assertEquals(c.fgMuted, textColor(TextRole.Caption, TextTone.Default, c))
        assertEquals(c.err, textColor(TextRole.Meta, TextTone.Danger, c))
        assertEquals(c.ok, textColor(TextRole.Body, TextTone.Ok, c))
        assertEquals(c.fgMuted, headingColor(HeadingRole.Section, c))
        assertEquals(LightColors.fg, headingColor(HeadingRole.Title, LightColors))
    }
}
