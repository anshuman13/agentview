package no.pradhan.agentview.nativeapp.net

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Test

class AttemptTest {
    @Test(expected = CancellationException::class)
    fun cancellationPropagates() {
        runBlocking { attempt<Int> { throw CancellationException("gone") } }
    }
}
