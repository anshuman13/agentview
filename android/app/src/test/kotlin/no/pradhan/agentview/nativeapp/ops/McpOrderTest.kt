package no.pradhan.agentview.nativeapp.ops

import no.pradhan.agentview.nativeapp.net.McpServer
import org.junit.Assert.assertEquals
import org.junit.Test

class McpOrderTest {
    @Test
    fun needsYouComesFirst() {
        val rows = listOf("a" to "connected", "b" to "failed", "c" to "disabled", "d" to "needs-auth", "e" to "pending")
            .map { (name, status) -> McpRow(McpServer(name, status)) }
        assertEquals(listOf("b", "d", "a", "c", "e"), mcpNeedsFirst(rows).map { it.name })
    }
}
