package no.pradhan.agentview.nativeapp.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MessageSearchTest {
    @Test fun queryStartsAtThreeCharacters() {
        assertNull(messageQuery(" ab "))
        assertEquals("retry", messageQuery(" retry "))
    }
}
