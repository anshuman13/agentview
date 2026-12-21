package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.chat.transcript.CMD_PREVIEW
import no.pradhan.agentview.nativeapp.chat.transcript.cmdPreview
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TalkTimeTest {
    @Test fun countsWordsPerLabel() {
        val s = talkTime("Transcript\n00:01\nAda Lovelace: one two three\nBob Ray: four\nAda Lovelace: five six")
        assertEquals(listOf("Ada Lovelace", "Bob Ray"), s.map { it.name })
        assertEquals(5, s[0].words)
        assertEquals(5.0 / 6, s[0].share, 1e-9)
    }

    @Test fun aOneOffLabelWithoutHeadingIsNotASpeaker() {
        assertTrue(talkTime("Summary: we agreed on things\nand more").isEmpty())
    }
}

class LeftoversTest {
    @Test fun commandPreviewClampsByCharacters() {
        val path = "/Users/oda/workspace/" + "a".repeat(300)
        val p = cmdPreview("$path --flag")
        assertTrue(p.startsWith("$ /Users/oda/workspace/"))
        assertEquals(CMD_PREVIEW + 3, p.length)
        assertTrue(p.endsWith("…"))
        assertEquals("$ ls ⏎ pwd", cmdPreview("ls\npwd"))
    }
}
