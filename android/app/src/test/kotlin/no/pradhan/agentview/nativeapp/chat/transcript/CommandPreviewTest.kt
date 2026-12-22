package no.pradhan.agentview.nativeapp.chat.transcript

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CommandPreviewTest {
    @Test fun commandPreviewClampsByCharacters() {
        val path = "/Users/oda/workspace/" + "a".repeat(300)
        val p = cmdPreview("$path --flag")
        assertTrue(p.startsWith("$ /Users/oda/workspace/"))
        assertEquals(CMD_PREVIEW + 3, p.length)
        assertTrue(p.endsWith("…"))
        assertEquals("$ ls ⏎ pwd", cmdPreview("ls\npwd"))
    }
}
