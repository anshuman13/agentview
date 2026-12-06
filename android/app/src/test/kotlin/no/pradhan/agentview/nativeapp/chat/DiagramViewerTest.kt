package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.transcript.diagramRenderJs
import org.junit.Assert.assertEquals
import org.junit.Test

class DiagramViewerTest {
    @Test fun renderCallQuotesTheSourceAndPassesTheTheme() {
        assertEquals(
            "(function go(){if(typeof window.render==='function')window.render(\"flowchart TD\\n  A[\\\"x\\\"] --> " +
                "B\",true);else setTimeout(go,50)})()",
            diagramRenderJs("flowchart TD\n  A[\"x\"] --> B", true),
        )
    }
}
