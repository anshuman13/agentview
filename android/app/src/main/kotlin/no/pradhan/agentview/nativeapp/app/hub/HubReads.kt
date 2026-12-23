package no.pradhan.agentview.nativeapp.app.hub

import no.pradhan.agentview.nativeapp.chat.MessageHit
import no.pradhan.agentview.nativeapp.chat.outline.OutlineRow
import no.pradhan.agentview.nativeapp.codex.autopilot.parseGitLog
import no.pradhan.agentview.nativeapp.codex.autopilot.parseRunDiff
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.workspace.GitStatus
import no.pradhan.agentview.nativeapp.workspace.diffPath
import no.pradhan.agentview.nativeapp.workspace.parseBranchDiff
import no.pradhan.agentview.nativeapp.workspace.parseBranchList
import no.pradhan.agentview.nativeapp.workspace.parseCommitDiff
import no.pradhan.agentview.nativeapp.workspace.parseDir
import no.pradhan.agentview.nativeapp.workspace.parseFile
import no.pradhan.agentview.nativeapp.workspace.parseGitOperation
import no.pradhan.agentview.nativeapp.workspace.parseGitStatus
import no.pradhan.agentview.nativeapp.workspace.parseSearch
import no.pradhan.agentview.nativeapp.workspace.parseSketches
import no.pradhan.agentview.nativeapp.workspace.parseTerms

// The server reads the screens make, so their paths live in net/ (web: each feature's API file).
fun fileRoute(path: String) = "/api/file?path=${enc(path)}"
suspend fun Hub.readFile(path: String, chat: String = pageChat) = parseFile(api.get(fileRoute(path), chat))
suspend fun Hub.readDir(path: String) = parseDir(read("/api/dir?path=${enc(path)}"))
suspend fun Hub.searchFiles(q: String) = parseSearch(read("/api/search?q=${enc(q)}"))
suspend fun Hub.chatFiles(chat: String): List<String> = protocolJson.decodeFromString(api.get("/api/files", chat))
suspend fun Hub.chatOutline(chat: String): List<OutlineRow> =
    protocolJson.decodeFromString(api.get("/api/chat/outline", chat))
suspend fun Hub.gitStatus() = parseGitStatus(read("/api/git/status"))

// The status, with what git has stopped in when files outside the chat's folder are staged.
suspend fun Hub.changesStatus(): GitStatus {
    val status = gitStatus()
    if (status.outside.staged.isEmpty()) return status
    return status.copy(operation = parseGitOperation(read("/api/git/graph?limit=1")))
}
suspend fun Hub.branchDiff(
    base: String? = null,
    hideWs: Boolean = false,
    scope: String? = null
) = parseBranchDiff(read(diffPath("branch", mapOf("base" to base, "scope" to scope), hideWs)))
suspend fun Hub.branches() = parseBranchList(read("/api/git/branches"))
suspend fun Hub.commitDiff(
    hash: String,
    hideWs: Boolean = false
) = parseCommitDiff(read(diffPath("show", mapOf("hash" to hash), hideWs)))
fun Hub.git(
    action: String,
    body: String,
    failure: String,
    done: (Boolean) -> Unit
) = write("/api/git/$action", body, failure, done)
suspend fun Hub.terminals() = parseTerms(read("/api/terms"))
fun Hub.newTerminal(failure: String, done: (Boolean) -> Unit) = write("/api/terms", "", failure, done)
suspend fun Hub.sketches() = parseSketches(read("/api/sketches"))
suspend fun Hub.featureUseCounts() = api.featureUse()
suspend fun Hub.subChats(session: String, all: Boolean = false) = api.subChats(session, all)
suspend fun Hub.subChatEvents(session: String, before: String) = api.subChatEvents(session, before)
suspend fun Hub.rewindPreview(chat: String, id: String) = api.rewindPreview(chat, id)
suspend fun Hub.searchMessages(
    q: String
): List<MessageHit> = protocolJson.decodeFromString(read("/api/sessions/search?q=${enc(q)}"))
suspend fun Hub.runDiff(run: String) = parseRunDiff(read("/api/runs/diff?run=${enc(run)}"))
suspend fun Hub.runCommits(run: ChatRun) = parseGitLog(api.get("/api/git/log?since=${run.startedAt}", run.chatId))
