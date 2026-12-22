package no.pradhan.agentview.nativeapp.codex.setup

import no.pradhan.agentview.nativeapp.net.ApiError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PAGE = "https://example.com/login"

class SetupLogicTest {
    private val paste = SignIn("waiting", paste = true, url = PAGE, slot = "Work")
    private val type = SignIn("waiting", url = PAGE, userCode = "ABCD-1234")
    private fun ok(s: SignIn) = Result.success(s)
    private fun failed(why: String, code: Int = 0) = Result.failure<SignIn>(ApiError(why, code))

    @Test fun onlyRowsThatNeedSomethingShow() {
        val rows = listOf(SetupRow("hub", "ok", "The hub answers"), SetupRow("codex", "expired", "Codex is signed out"))
        assertEquals(listOf("codex"), shownSetup(rows).map { it.id })
        assertTrue(setupDue(0, 60_000))
        assertFalse(setupDue(1, 60_000))
    }

    @Test fun aSignInAsksForTheCodeOrShowsIt() {
        assertEquals(Step.Paste(PAGE, "Work"), started(ok(paste)))
        assertEquals(Step.Type(PAGE, "ABCD-1234"), started(ok(type)))
        assertEquals(Step.Done, started(ok(SignIn("done"))))
        assertEquals(Step.Failed("No link"), started(ok(SignIn("failed", error = "No link"))))
        // Only a web page is opened.
        assertEquals(Step.Failed("The sign-in gave no link"), started(ok(paste.copy(url = "intent://x"))))
        assertEquals(Step.Failed("The sign-in gave no code to type"), started(ok(type.copy(userCode = null))))
    }

    @Test fun aClaudeLinkNamesTheBrowserToUse() {
        assertEquals("Open it in the browser or private window that has your Work account", whereToOpen("Work"))
        assertTrue(whereToOpen(null).endsWith("has this account"))
    }

    @Test fun anAccountRowSaysWhoAndWhatItsButtonDoes() {
        fun look(state: String, email: String?) =
            ClaudeAccount("claude:alt", "Work", state, email, email?.let { "Example Ltd" }).let { it.who to it.button }
        val sam = "sam@example.com"
        assertEquals("sam@example.com · Example Ltd" to "Switch account", look("in", sam))
        assertEquals("Signed in" to "Switch account", look("in", null))
        assertEquals("Signed out · sam@example.com · Example Ltd" to "Sign in", look("lost", sam))
        assertEquals("Not signed in" to "Sign in", look("none", null))
        assertFalse(sam in ClaudeAccounts("Mac", listOf(ClaudeAccount("a", "Work", "in", sam))).toString())
    }

    @Test fun aCodeThatDidNotEndTheSignInWasNotAccepted() {
        assertEquals(Step.Failed("The code was not accepted"), afterCode(ok(paste)))
        assertEquals(Step.Done, afterCode(ok(SignIn("done"))))
    }

    @Test fun aLookKeepsWaitingUntilTheServerKnowsMore() {
        assertNull(looked(ok(type)))
        assertNull(looked(failed("timeout")))
        assertEquals(Step.Done, looked(ok(SignIn("done"))))
        assertEquals(Step.Failed("This sign-in is over"), looked(failed("No sign-in", 404)))
    }
}
