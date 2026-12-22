package no.pradhan.agentview.nativeapp.codex.setup

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.ops.UsageAccount
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import kotlin.math.roundToInt

// What AgentView still needs (shared/workspace/setup.ts) and the steps of a sign-in, the same as the desktop's
// (desktop/app/src/hub/setup/rules.rs).

@Serializable
data class SetupAction(val label: String, val kind: String, val value: String = "")

@Serializable
data class SetupRow(val id: String, val state: String, val text: String, val action: SetupAction? = null)

// toString leaves the email out, so it cannot end up in a log.
@Serializable
data class ClaudeAccount(
    val id: String,
    val slot: String,
    val state: String = "none",
    val email: String? = null,
    val org: String? = null,
    val same: String? = null
) {
    override fun toString() = "ClaudeAccount($id, $state)"
}

@Serializable
data class ClaudeAccounts(val mac: String = "", val accounts: List<ClaudeAccount> = emptyList())

// The line under an account's name. The organisation is there only when another account has the same email, because
// then it is what tells them apart.
fun accountLine(account: ClaudeAccount, all: List<ClaudeAccount>): String {
    val twice = account.email != null && all.count { it.email == account.email } > 1
    val who = listOfNotNull(account.email, account.org.takeIf { twice }).joinToString(" · ")
    return when (account.state) {
        "in" -> who.ifEmpty { "Signed in" }
        "lost" -> listOf("Signed out", who).filter { it.isNotEmpty() }.joinToString(" · ")
        else -> "Not signed in"
    }
}

// The usage of a sign-in's account: "claude:alt" is "alt" there, "codex" is "codex".
fun usageOf(usage: List<UsageAccount>?, id: String): UsageAccount? =
    usage?.firstOrNull { it.account == id.removePrefix("claude:") }

fun weekUsed(usage: List<UsageAccount>?, id: String): String =
    usageOf(usage, id)?.latest?.week?.let { "${it.pct.roundToInt()}% of the week" }.orEmpty()

// Empty until the accounts are read.
fun signedInText(accounts: List<ClaudeAccount>?, providers: List<ProviderOption>): String {
    if (accounts == null) return ""
    val n = accounts.count { it.state == "in" } + providers.count { it.id == "codex" && it.enabled }
    return if (n == 0) "Not signed in" else "$n signed in"
}

fun signInName(accounts: ClaudeAccounts?, signing: Signing): String = when {
    signing.id == "codex" -> "ChatGPT"
    else -> (signing.step as? Step.Paste)?.slot
        ?: accounts?.accounts?.firstOrNull { it.id == signing.id }?.slot
        ?: "Claude"
}

private const val CODE_LIMIT = 4096

// What the sign-in page gives is one word; a link or a sentence on the clipboard is something else and is not sent.
fun isCode(text: String): Boolean {
    val code = text.trim()
    return code.length in 1..CODE_LIMIT && "://" !in code && code.none { it.isWhitespace() }
}

// slot: the Claude account it signs in, such as Work. toString leaves the link and the code out, as in Step.Type.
@Serializable
data class SignIn(
    val state: String = "",
    val paste: Boolean = false,
    val url: String? = null,
    val userCode: String? = null,
    val error: String? = null,
    val slot: String? = null
) {
    override fun toString() = "SignIn($state)"
}

// A row whose kind this app does not know has no button.
private val KINDS = setOf("signin", "terminal", "post", "connectors", "page", "recheck")

val SetupRow.button get() = action?.takeIf { it.kind in KINDS }

private const val EVERY_MS = 60_000L

fun shownSetup(rows: List<SetupRow>) = rows.filter { it.state != "ok" }

fun setupDue(last: Long, now: Long) = now - last >= EVERY_MS

sealed interface Step {
    data object Starting : Step

    // The page shows a code to paste here.
    data class Paste(val url: String, val slot: String? = null) : Step {
        override fun toString() = "Paste"
    }

    // The page asks for this code.
    data class Type(val url: String, val code: String) : Step {
        override fun toString() = "Type"
    }

    data object Checking : Step
    data object Done : Step
    data class Failed(val why: String) : Step
}

val Step.page
    get() = when (this) {
        is Step.Paste -> url
        is Step.Type -> url
        else -> null
    }

fun failure(e: Throwable) = loadErrorText(e.message?.ifEmpty { null } ?: "Request failed")

fun started(reply: Result<SignIn>): Step {
    val s = reply.getOrElse { return Step.Failed(failure(it)) }
    val url = s.url?.takeIf { it.startsWith("https://") }
    return when {
        s.state == "done" -> Step.Done
        s.state != "waiting" -> Step.Failed(s.error ?: "The sign-in failed")
        url == null -> Step.Failed("The sign-in gave no link")
        s.paste -> Step.Paste(url, s.slot)
        s.userCode == null -> Step.Failed("The sign-in gave no code to type")
        else -> Step.Type(url, s.userCode)
    }
}

// A sign-in that still waits after its code did not take it.
fun afterCode(reply: Result<SignIn>): Step =
    started(reply).let { if (it.page == null) it else Step.Failed("The code was not accepted") }

// The sign-in on the Mac may repeat what it was given, so a failure that holds the code is said in other words.
fun withoutCode(step: Step, code: String): Step =
    if (step is Step.Failed && code in step.why) Step.Failed("The code was not accepted") else step

// What a look at a waiting sign-in changes. Null keeps the step: it still waits, or the server did not answer.
fun looked(reply: Result<SignIn>): Step? {
    val error = reply.exceptionOrNull() ?: return started(reply).takeIf { it.page == null }
    // The server restarted, or the sign-in was cancelled elsewhere.
    return if ((error as? ApiError)?.code == HTTP_NOT_FOUND) Step.Failed("This sign-in is over") else null
}

private const val HTTP_NOT_FOUND = 404
