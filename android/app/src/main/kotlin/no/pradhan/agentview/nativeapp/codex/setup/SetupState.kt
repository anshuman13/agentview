package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

data class Signing(val id: String, val step: Step, val notYet: Boolean = false)

// The setup rows of the Status sheet, whose faults the thread names. They are read when the thread opens and when the
// app comes back to it, at most once a minute, and after an action.
class SetupState(private val scope: CoroutineScope, private val api: SetupApi) {
    var rows by mutableStateOf<List<SetupRow>>(emptyList())
        private set

    // The row whose action runs, and the one whose action failed with why.
    var busy by mutableStateOf<String?>(null)
        private set
    var failed by mutableStateOf<Pair<String, String>?>(null)
        private set
    var signing by mutableStateOf<Signing?>(null)
        private set

    // The Claude accounts in Settings, read when Settings opens and after a sign-in.
    var accounts by mutableStateOf<ClaudeAccounts?>(null)
        private set
    var accountsFailed by mutableStateOf<String?>(null)
        private set
    private var last = 0L

    // Count the requests: the answer to an earlier one is dropped.
    private var reads = 0
    private var asks = 0
    private var accountReads = 0

    fun look() {
        check(pressed = false)
        if (setupDue(last, System.currentTimeMillis())) read()
    }

    // Another Mac has its own rows.
    fun reset() {
        reads++
        asks++
        accountReads++
        last = 0
        accounts = null
        accountsFailed = null
        rows = emptyList()
        busy = null
        failed = null
        signing = null
    }

    private fun read() {
        last = System.currentTimeMillis()
        val n = ++reads
        scope.launch {
            val got = api.rows()
            if (n != reads) return@launch
            val acted = busy
            busy = null
            if (signing?.step == Step.Done) signing = null
            got.onSuccess { rows = shownSetup(it) }.onFailure {
                last = 0
                if (acted != null) failed = acted to failure(it)
            }
        }
    }

    fun readAccounts() {
        val n = ++accountReads
        scope.launch {
            val got = api.accounts()
            if (n != accountReads) return@launch
            got.onSuccess { accounts = it }
            accountsFailed = got.exceptionOrNull()?.let(::failure)
        }
    }

    fun recheck(row: SetupRow) {
        failed = null
        busy = row.id
        read()
    }

    fun post(row: SetupRow, path: String) {
        failed = null
        busy = row.id
        val n = reads
        scope.launch {
            val done = api.run(path)
            if (n != reads) return@launch
            done.onSuccess { read() }.onFailure {
                busy = null
                failed = row.id to failure(it)
            }
        }
    }

    // The rest is done on the Mac, so the row stays until it is read again.
    fun connectors(row: SetupRow, account: String, opened: () -> Unit) {
        failed = null
        busy = row.id
        val n = reads
        scope.launch {
            val done = api.connectors(account)
            if (n != reads) return@launch
            busy = null
            done.onSuccess { opened() }.onFailure { failed = row.id to failure(it) }
        }
    }

    // Starts the sign-in on the Mac and opens its page here. The page approves the account the browser is signed in
    // to, so SignInPage also offers the link for another browser. Only one runs, so another one ends.
    fun signIn(id: String, open: (String) -> Unit) {
        if (signing?.let { it.id != id } == true) cancel()
        failed = null
        ask(id, Step.Starting, { api.signIn(id) }) { reply ->
            started(reply).also { it.page?.let(open) }
        }
    }

    fun sendCode(code: String) {
        val id = signing?.takeIf { it.step is Step.Paste }?.id ?: return
        val sent = code.trim()
        ask(id, Step.Checking, { api.sendCode(id, sent) }) { withoutCode(afterCode(it), sent) }
    }

    // Whether a sign-in that waits for its page went through, asked on coming back from it and on Check.
    fun check(pressed: Boolean) {
        val s = signing?.takeIf { it.step.page != null } ?: return
        ask(s.id, s.step, { api.signInState(s.id) }) { reply ->
            looked(reply) ?: s.step.also { if (pressed) signing = s.copy(notYet = true) }
        }
    }

    fun cancel() {
        val s = signing ?: return
        asks++
        signing = null
        scope.launch { api.cancel(s.id) }
    }

    // Sends one request of the sign-in and shows `step` meanwhile; `next` gives the step after it.
    private fun ask(id: String, step: Step, call: suspend () -> Result<SignIn>, next: (Result<SignIn>) -> Step) {
        val n = ++asks
        if (signing?.step != step) signing = Signing(id, step)
        scope.launch {
            val reply = call()
            if (n != asks) return@launch
            val to = next(reply)
            if (signing?.step != to) signing = Signing(id, to)
            if (to == Step.Done) {
                read()
                if (accounts != null) readAccounts()
            }
        }
    }
}
