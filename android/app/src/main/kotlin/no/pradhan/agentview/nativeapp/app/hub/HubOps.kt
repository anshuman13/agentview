package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.ConnectorGroup
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.ops.DeployJob
import no.pradhan.agentview.nativeapp.ops.DeployStatus
import no.pradhan.agentview.nativeapp.ops.DeployVersion
import no.pradhan.agentview.nativeapp.ops.PrCheck
import no.pradhan.agentview.nativeapp.ops.PullChat
import no.pradhan.agentview.nativeapp.ops.PullRequest
import no.pradhan.agentview.nativeapp.ops.PullRequestDetail
import no.pradhan.agentview.nativeapp.ops.UsageReport
import no.pradhan.agentview.nativeapp.ops.connectorToggleBody
import no.pradhan.agentview.nativeapp.ops.connectorToggled
import no.pradhan.agentview.nativeapp.ops.deployBody
import no.pradhan.agentview.nativeapp.ops.fixBody
import no.pradhan.agentview.nativeapp.ops.mcpAuthUrl
import no.pradhan.agentview.nativeapp.ops.mcpGroupBody
import no.pradhan.agentview.nativeapp.ops.mcpStatusCmd
import no.pradhan.agentview.nativeapp.ops.openConnectorsBody
import no.pradhan.agentview.nativeapp.ops.parseConnectorGroups
import no.pradhan.agentview.nativeapp.ops.parseDeploy
import no.pradhan.agentview.nativeapp.ops.parseDeployJob
import no.pradhan.agentview.nativeapp.ops.parseDeployVersion
import no.pradhan.agentview.nativeapp.ops.parseMcp
import no.pradhan.agentview.nativeapp.ops.parsePullChat
import no.pradhan.agentview.nativeapp.ops.parsePullDetail
import no.pradhan.agentview.nativeapp.ops.parsePulls
import no.pradhan.agentview.nativeapp.ops.parseUsage
import no.pradhan.agentview.nativeapp.ops.rollbackBody
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import no.pradhan.agentview.nativeapp.workspace.findingBody
import no.pradhan.agentview.nativeapp.workspace.parseFindings

suspend fun Hub.deployJob(id: String): DeployJob = parseDeployJob(read("/api/deploy/job/$id"))

suspend fun Hub.deployStatus(app: String): DeployStatus = parseDeploy(
    read("/api/deploy/status" + if (app.isNotEmpty()) "?app=${enc(app)}" else "")
)

// What a deploy of `ref` (main when empty) would send, and what to ask first.
suspend fun Hub.deployVersion(app: String, env: String, ref: String): DeployVersion = parseDeployVersion(
    read("/api/deploy/version?app=${enc(app)}&env=${enc(env)}&ref=${enc(ref)}")
)

// Why the server sent nothing goes to `refused` in place of a notice.
fun Hub.runDeploy(
    app: String,
    env: String,
    v: DeployVersion,
    refused: (String) -> Unit,
    done: (DeployJob?) -> Unit
) {
    var out: DeployJob? = null
    var why: String? = null
    writes.run("Could not start the deploy", {
        try {
            out = parseDeployJob(api.post("/api/deploy/run", deployBody(app, env, v), pageChat, slow = true))
        } catch (e: ApiError) {
            why = loadErrorText(e.message.orEmpty())
        }
    }) {
        why?.let(refused)
        done(out)
    }
}

fun Hub.rollbackDeploy(app: String, env: String, sha: String, done: (DeployJob?) -> Unit) =
    write("/api/deploy/rollback", rollbackBody(app, env, sha), "Could not start the deploy", ::parseDeployJob, done)

suspend fun Hub.reviewFindings(target: String): ReviewFindings? = parseFindings(
    read("/api/findings?target=${enc(target)}")
)

// The last review a chat did, as it is now.
suspend fun Hub.readChatFindings(chat: String) {
    val last = parseFindings(api.get("/api/findings/chat", chat))
    if (last == null) chatFindings.value -= chat else setFindings(last.repo, last.target, last)
}

private fun Hub.answerFinding(
    chat: String,
    review: ReviewFindings,
    f: Finding?,
    action: String,
    failure: String,
    done: (Boolean) -> Unit
) = writes.run(failure, {
    val now = parseFindings(api.post("/api/findings/$action", findingBody(review.target, f), chat))
    if (now != null) setFindings(review.repo, review.target, now)
}, done)

// Leaves a finding as it is, with Undo, which works from any page: it goes to the chat the finding was left in.
fun Hub.leaveFinding(
    chat: String,
    review: ReviewFindings,
    f: Finding,
    onBack: () -> Unit = {
    },
    done: (Boolean) -> Unit = {
    }
) = answerFinding(chat, review, f, "dismiss", "The finding could not be left") { ok ->
    if (ok) {
        notify("Left as it is") {
            answerFinding(chat, review, f, "restore", "The finding could not be brought back") { if (it) onBack() }
        }
    }
    done(ok)
}

// Tells the chat to fix a finding, or all that wait.
fun Hub.fixFinding(chat: String, review: ReviewFindings, f: Finding?, done: (Boolean) -> Unit) =
    answerFinding(chat, review, f, "fix", "The chat could not be told to fix it", done)

// One PR list per folder, shared by the chat's PR strip and the Sessions rows (web usePullRequests); fresh replaces it.
class PullCache {
    var cwd: String? = null
    var at = 0L
    var list: Deferred<Result<List<PullRequest>>>? = null
}

private const val PULLS_TTL = 30_000L

suspend fun Hub.pulls(fresh: Boolean): List<PullRequest> {
    val cwd = store.state.value.let { s -> s.session?.cwd ?: s.live.firstOrNull { it.id == s.shownId }?.cwd }
    val c = pullCache
    val now = System.currentTimeMillis()
    val hit = c.list?.takeIf { !fresh && c.cwd == cwd && (it.isActive || now - c.at < PULLS_TTL) }
    val list = hit ?: viewModelScope.async {
        attempt { parsePulls(read("/api/gh/prs" + if (fresh) "?fresh=1" else "")) }
    }.also {
        c.cwd = cwd
        c.at = now
        c.list = it
    }
    return list.await().onFailure { if (c.list === list) c.list = null }.getOrThrow()
}

suspend fun Hub.pullDetail(number: Int): PullRequestDetail = parsePullDetail(read("/api/gh/pr/$number"))

fun Hub.actOnPull(number: Int, action: String, body: String, failure: String, done: (Boolean) -> Unit) =
    write("/api/gh/pr/$number/$action", body, failure, done)

fun Hub.fixPull(number: Int, check: PrCheck, done: (PullChat?) -> Unit) =
    pullChat("/api/gh/pr/$number/fix", fixBody(check), "Could not start the fix", done)

fun Hub.openPull(number: Int, done: (PullChat?) -> Unit) =
    pullChat("/api/gh/pr/$number/open", "{}", "Could not open the branch", done)

// Making a folder for the branch can take a minute.
private fun Hub.pullChat(path: String, body: String, failure: String, done: (PullChat?) -> Unit) {
    var out: PullChat? = null
    writes.run(failure, { out = parsePullChat(api.post(path, body, pageChat, slow = true)) }) { done(out) }
}

suspend fun Hub.usage(days: Int = 30): UsageReport = parseUsage(read("/api/usage?days=$days"))

suspend fun Hub.mcpConnectors(refresh: Boolean): List<ConnectorGroup> = parseConnectorGroups(
    read("/api/mcp/connectors" + if (refresh) "?refresh=1" else "")
)

fun Hub.setMcpConnector(id: String, enabled: Boolean, done: (Boolean) -> Unit) =
    write(
        "/api/mcp/connectors",
        connectorToggleBody(id, enabled),
        "Could not change the connector",
        ::connectorToggled
    ) {
        if (it == false) notify("This connector cannot be turned on or off here")
        done(it == true)
    }

suspend fun Hub.mcpProbe(refresh: Boolean): List<McpServer> = parseMcp(
    read("/api/mcp/probe" + if (refresh) "?refresh=1" else "")
)

// Both open the login page in a browser on the Mac, where the accounts are signed in.
fun Hub.openConnectors(account: String?, done: (Boolean) -> Unit) =
    writes.run("Could not open claude.ai", { api.post("/api/open", openConnectorsBody(account), pageChat) }, done)

fun Hub.loginMcp(name: String, live: Boolean, done: (Boolean) -> Unit) {
    var opened = false
    writes.run("Could not start the login", {
        if (!live) attempt { api.post("/api/mcp/add?name=${enc(name)}", "", pageChat) }
        opened = mcpAuthUrl(api.post("/api/mcp/login?name=${enc(name)}", "", pageChat)) != null
        if (!opened) quietCommand(mcpStatusCmd())
    }) { ok -> done(ok && opened) }
}

fun Hub.saveMcpGroup(service: String, group: String, done: (Boolean) -> Unit) =
    write("/api/mcp/groups", mcpGroupBody(service, group), "Could not save the group", done)
