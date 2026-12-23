package no.pradhan.agentview.nativeapp.chat.router

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.net.ApiError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val KEY = "sk-or-test-0001"

@OptIn(ExperimentalCoroutinesApi::class)
class RouterStateTest {
    @Test fun aRefusedKeyIsNotInTheError() = runTest {
        var saved = false
        val router = RouterState(this) { patch, _ -> throw ApiError("Bad key $patch", 400) }
        router.saveKey(KEY) { saved = true }
        advanceUntilIdle()
        assertEquals("Could not save the key. Check that it is whole.", router.failed)
        assertFalse(saved)
        assertFalse(router.busy)
    }

    @Test fun aSavedKeyIsSentOnceAndForgotten() = runTest {
        val sent = mutableListOf<String>()
        var saved = false
        val router = RouterState(this) { patch, _ ->
            patch?.let { sent += it.toString() }
            RouterView(hasKey = true)
        }
        router.saveKey(" $KEY ") { saved = true }
        advanceUntilIdle()
        assertEquals(listOf("""{"key":"$KEY"}"""), sent)
        assertTrue(saved)
        assertFalse(KEY in router.view.toString())
    }

    @Test fun aStarThatIsNotSavedGoesAway() = runTest {
        var works = true
        val router = RouterState(this) { _, _ ->
            if (works) RouterView(hasKey = true, favorites = listOf("a/b")) else throw ApiError("No", 500)
        }
        router.read(false)
        advanceUntilIdle()
        works = false
        router.star("c/d", true)
        assertEquals(listOf("a/b", "c/d"), router.view?.favorites)
        advanceUntilIdle()
        assertEquals(listOf("a/b"), router.view?.favorites)
        assertEquals("Could not save the star", router.failed)
    }
}
