package no.pradhan.agentview.nativeapp.net

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class AttemptTest {
    @Test fun aThrownErrorComesBackAsAFailure() = runBlocking {
        val r = attempt<Int> { throw IOException("offline") }
        assertTrue(r.exceptionOrNull() is IOException)
        assertEquals(2, attempt { 2 }.getOrNull())
    }

    @Test(expected = CancellationException::class)
    fun cancellationPropagates() {
        runBlocking { attempt<Int> { throw CancellationException("gone") } }
    }
}
