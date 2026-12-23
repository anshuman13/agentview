package no.pradhan.agentview.nativeapp.codex.setup

import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.ops.UsageAccount
import no.pradhan.agentview.nativeapp.ops.UsageLatest
import no.pradhan.agentview.nativeapp.ops.UsageWindow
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

    private val sam = "sam@example.com"

    private fun account(state: String, email: String?, slot: String = "Work") =
        ClaudeAccount("claude:$slot", slot, state, email, email?.let { "$slot Ltd" })

    @Test fun anAccountRowSaysWho() {
        fun line(a: ClaudeAccount) = accountLine(a, listOf(a))
        assertEquals(sam, line(account("in", sam)))
        assertEquals("Signed in", line(account("in", null)))
        assertEquals("Signed out · $sam", line(account("lost", sam)))
        assertEquals("Not signed in", line(account("none", null)))
        assertFalse(sam in ClaudeAccounts("Mac", listOf(account("in", sam))).toString())
    }

    @Test fun theOrganisationShowsOnlyWhenTwoAccountsShareAnEmail() {
        val work = account("in", sam)
        val home = account("in", sam, "Home")
        val other = account("in", "alex@example.com", "Other")
        val all = listOf(work, home, other)
        assertEquals(listOf("$sam · Work Ltd", "$sam · Home Ltd", other.email), all.map { accountLine(it, all) })
    }

    @Test fun settingsSaysHowManyAreSignedIn() {
        val claude = listOf(account("in", sam), account("none", null))
        val codex = listOf(ProviderOption("codex", "Codex"))
        assertEquals("", signedInText(null, codex))
        assertEquals("1 signed in", signedInText(claude, codex.map { it.copy(enabled = false) }))
        assertEquals("2 signed in", signedInText(claude, codex))
        assertEquals("Not signed in", signedInText(emptyList(), emptyList()))
    }

    @Test fun theUsageOfASignInIsFoundByItsAccount() {
        val usage = listOf(UsageAccount("alt", latest = UsageLatest(week = UsageWindow(68.6))), UsageAccount("codex"))
        assertEquals("69% of the week", weekUsed(usage, "claude:alt"))
        assertEquals("", weekUsed(usage, "codex"))
        assertEquals("", weekUsed(null, "claude:alt"))
    }

    @Test fun onlyWhatLooksLikeACodeIsSent() {
        assertTrue(isCode(" abc123#def456 \n"))
        for (text in listOf("", "  ", PAGE, "two words")) assertFalse(text, isCode(text))
    }

    @Test fun theCodeIsNotInAnErrorOrALog() {
        val refused = afterCode(ok(SignIn("failed", error = "Bad code abc123")))
        assertEquals(Step.Failed("The code was not accepted"), withoutCode(refused, "abc123"))
        assertEquals(refused, withoutCode(refused, "xyz789"))
        assertFalse("ABCD-1234" in "$type ${Signing("codex", started(ok(type)))}")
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
