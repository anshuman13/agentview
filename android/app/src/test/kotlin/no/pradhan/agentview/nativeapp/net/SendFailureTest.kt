package no.pradhan.agentview.nativeapp.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException

class SendFailureTest {
    @Test
    fun onlyANetworkErrorSaysNotConnected() {
        assertEquals(SendFailure("Not connected, that did not reach the server"), sendFailure(IOException("reset")))
        assertEquals(SendFailure("Bad reply"), sendFailure(IllegalStateException("Bad reply")))
        assertEquals(SendFailure("No such chat", refused = true), sendFailure(ApiError("No such chat", 404)))
    }

    @Test
    fun aCancelledScopeIsThrownOn() {
        assertThrows(CancellationException::class.java) { sendFailure(CancellationException("left")) }
    }
}
