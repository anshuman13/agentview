package no.pradhan.agentview.nativeapp.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MessageSearchTest {
    @Test fun queryStartsAtThreeCharacters() {
        assertNull(messageQuery(" ab "))
        assertEquals("retry", messageQuery(" retry "))
    }

    @Test fun hitsReadWithoutMarkdownMarks() {
        assertEquals(
            "Fixed Retry in api.ts, see notes",
            hitText("## Fixed\n- **Retry** in `api.ts`, see [notes](docs/a.md)")
        )
        assertEquals("a quick word and send_now in *.kt", hitText("a *quick* word and send_now in *.kt"))
    }
}
