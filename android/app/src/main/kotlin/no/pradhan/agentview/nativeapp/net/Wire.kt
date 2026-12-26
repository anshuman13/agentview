package no.pradhan.agentview.nativeapp.net

import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.JsonObject

// Rows the server sends that several features read (shared/protocol.ts).

// A saved chat on the Mac (shared/protocol.ts SavedSession).
@Serializable
data class SavedSession(
    val sessionId: String,
    val title: String = "",
    val cwd: String = "",
    val gitBranch: String? = null,
    val lastModified: Long = 0,
    val firstPrompt: String? = null,
    val summary: String? = null,
    val provider: String? = null,
    val parentId: String? = null,
    val via: String? = null,
    val startedAt: Long? = null,
    val spawnedBy: String? = null,
    val sideOf: String? = null,
    val subs: String? = null,
    val members: List<String>? = null,
    val buildMembers: List<String>? = null,
    val missing: Boolean = false,
    // The marks of the chat's row (the server's rowMark); an open chat's own ones win.
    val unseen: Boolean = false,
    val failed: Boolean = false,
    // The builds the chat started, each as a row of its own (groupChats).
    @Transient val folded: List<SavedSession> = emptyList(),
)

@Serializable
data class Repo(
    val name: String,
    val cwd: String,
    val root: String = "",
    val kind: String = "other",
    val branch: String = "",
    val dirty: Int = 0,
    val lastCommit: Double = 0.0
)

@Serializable
data class Worktree(val id: String = "", val repo: String = "", val cwd: String, val name: String = "")

// An archived chat (shared/protocol.ts BinnedSession). The server deletes it at `until`; without one it stays.
@Serializable
data class BinnedSession(
    val sessionId: String,
    val title: String = "",
    val cwd: String = "",
    val lastModified: Long = 0,
    val deletedAt: Long = 0,
    val until: Long? = null
)

// What /code-review reported for a PR number or the working tree ("local") of one repo
// (shared/protocol.ts ReviewFindings).
@Serializable data class Finding(
    val file: String = "",
    val line: Int = 0,
    val summary: String = "",
    val failure: String? = null,
    val category: String? = null,
    val verdict: String? = null,
    val weight: String? = null,
    val code: FoundCode? = null
)

// The lines around a finding, from line `start`.
@Serializable data class FoundCode(val start: Int = 1, val lines: List<String> = emptyList())

@Serializable data class ReviewFindings(
    val repo: String = "",
    val target: String = "",
    val at: Long = 0,
    val findings: List<Finding> = emptyList(),
    val done: Int = 0,
    val chat: String? = null
)

// shared/protocol.ts McpServer.
@Serializable data class McpTool(
    val name: String,
    val title: String? = null,
    val description: String = "",
    val readOnly: Boolean = false,
    val destructive: Boolean = false,
    val inputSchema: JsonObject? = null
)

@Serializable
data class McpServer(
    val name: String,
    val status: String = "",
    val scope: String? = null,
    val type: String? = null,
    val command: String? = null,
    val env: List<String>? = null,
    val version: String? = null,
    val ms: Long? = null,
    val error: String? = null,
    val tools: List<McpTool>? = null,
)
