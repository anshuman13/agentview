package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WholeOutputTest {
    @Test fun theLastLineIsInTheLastPart() {
        val lines = (1..500).map { "test $it pass" } + listOf("", "x".repeat(9000), "113 pass, 0 fail")
        val parts = outputParts(lines.joinToString("\n") + "\n")
        assertTrue(parts.last().endsWith("\n113 pass, 0 fail"))
        assertEquals(lines.joinToString("").length, parts.joinToString("").replace("\n", "").length)
    }

    @Test fun oneThatDidNotLoadCanBeAskedForAgainAndOneThatIsGoneSaysSo() {
        val answers = ArrayDeque(listOf<CompletableDeferred<String?>>(CompletableDeferred(), CompletableDeferred()))
        val asked = answers.toList()
        val outputs = WholeOutputs(CoroutineScope(Dispatchers.Unconfined)) { _, step ->
            if (step == "gone") null else answers.removeFirst().await()
        }
        outputs.open(null, "a")
        assertEquals(Whole.Loading, outputs.of("a"))
        asked[0].completeExceptionally(IllegalStateException("offline"))
        assertEquals(Whole.Failed, outputs.of("a"))
        outputs.open(null, "a")
        asked[1].complete("all of it")
        assertEquals(Whole.Here("all of it"), outputs.of("a"))
        outputs.open(null, "gone")
        assertEquals(Whole.Gone, outputs.of("gone"))
    }
}
