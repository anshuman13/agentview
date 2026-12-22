package no.pradhan.agentview.nativeapp.codex.setup

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.ui.loadErrorText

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

// The email and organisation, or the state when they are not known.
val ClaudeAccount.who: String
    get() {
        val who = listOfNotNull(email, org).joinToString(" · ")
        return when {
            state == "in" -> who.ifEmpty { "Signed in" }
            state == "lost" && who.isNotEmpty() -> "Signed out · $who"
            else -> "Not signed in"
        }
    }

val ClaudeAccount.button get() = if (state == "in") "Switch account" else "Sign in"

// slot: the Claude account it signs in, such as Work.
@Serializable
data class SignIn(
    val state: String = "",
    val paste: Boolean = false,
    val url: String? = null,
    val userCode: String? = null,
    val error: String? = null,
    val slot: String? = null
)

// A row whose kind this app does not know has no button.
private val KINDS = setOf("signin", "terminal", "post", "connectors", "page", "recheck")

val SetupRow.button get() = action?.takeIf { it.kind in KINDS }

private const val EVERY_MS = 60_000L

fun shownSetup(rows: List<SetupRow>) = rows.filter { it.state != "ok" }

fun setupDue(last: Long, now: Long) = now - last >= EVERY_MS

sealed interface Step {
    data object Starting : Step

    // The page shows a code to paste here.
    data class Paste(val url: String, val slot: String? = null) : Step

    // The page asks for this code.
    data class Type(val url: String, val code: String) : Step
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

// Where to open a Claude sign-in: a browser approves the account it is already signed in to.
fun whereToOpen(slot: String?) =
    "Open it in the browser or private window that has ${if (slot == null) "this account" else "your $slot account"}"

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

// What a look at a waiting sign-in changes. Null keeps the step: it still waits, or the server did not answer.
fun looked(reply: Result<SignIn>): Step? {
    val error = reply.exceptionOrNull() ?: return started(reply).takeIf { it.page == null }
    // The server restarted, or the sign-in was cancelled elsewhere.
    return if ((error as? ApiError)?.code == HTTP_NOT_FOUND) Step.Failed("This sign-in is over") else null
}

private const val HTTP_NOT_FOUND = 404
