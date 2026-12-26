package no.pradhan.agentview.nativeapp.net

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

val protocolJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
}

// shared/protocol.ts ChatEvent: one flat class covering the kinds this client reads (user, assistant, tool_use, agent,
// result, system).
// Fields not present on a kind keep their defaults. For tool_use, `summary` is the one-line description; for agent it
// is `description`.
@Immutable
@Serializable
data class ChatEvent(
    val id: String,
    val kind: String,
    val text: String = "",
    val streaming: Boolean = false,
    val name: String = "",
    val summary: String = "",
    // What the tool of an MCP server does while it runs, "Reading your calendar".
    val doing: String? = null,
    val description: String = "",
    val isError: Boolean = false,
    val error: Boolean = false,
    val queued: Boolean = false,
    // While it is queued: it can be taken back.
    val removable: Boolean = false,
    // The agent had read it before it could be taken back.
    val alreadyRead: Boolean = false,
    // Sent while the agent was working and read at its next step: it joins the running turn.
    val midTurn: Boolean = false,
    val voice: Boolean = false,
    val at: Long = 0,
    val input: JsonObject = JsonObject(emptyMap()),
    val toolUseId: String = "",
    // The text is only the first part of a step's output.
    val cut: Boolean = false,
    val parent: String? = null,
    val agent: String? = null,
    val tokens: TurnTokens? = null,
    val model: String? = null,
    val stopping: Boolean = false,
    val stopped: Boolean = false,
    // A chat that goes on from a reply of another one starts here.
    val starts: Boolean = false,
    val rule: String = "",
    val reason: String = "",
    val allowed: Boolean = false,
    // The folder a blocked tool needs.
    val dir: String? = null,
    val next: List<String> = emptyList(),
    val status: String = "",
    val subagentType: String = "",
    val prompt: String = "",
    val startedAt: Long = 0,
    val endedAt: Long? = null,
    val progress: String? = null,
    val usage: AgentUsage? = null,
    val background: Boolean = false,
    val group: String? = null,
    val files: List<ReviewFile> = emptyList(),
    val result: String = "",
    // A review: the last undo that can be brought back, and how many undone changes came back.
    val undoneAt: Long? = null,
    val back: Int? = null,
    val reset: Long? = null,
    val from: String? = null,
    // The prompt this says was not sent.
    val unsent: String? = null,
    // This app's own mark: drawn before the server has it.
    @Transient val sending: Boolean = false,
)

// A file of a review event: hunks are the runs of changed lines; a created or binary file has none and is decided
// whole. state is kept or undone once decided.
@Immutable
@Serializable
data class ReviewFile(
    val path: String,
    val hunks: List<ReviewHunk> = emptyList(),
    val created: Boolean = false,
    val binary: Boolean = false,
    val large: Boolean = false,
    // The text of a new file that is not large.
    val lines: List<String>? = null,
    val name: String? = null,
    val state: String? = null
)

@Immutable
@Serializable
data class ReviewHunk(
    val line: Int = 0,
    val del: List<String> = emptyList(),
    val add: List<String> = emptyList(),
    // The unchanged lines around it.
    val before: List<String> = emptyList(),
    val after: List<String> = emptyList(),
    // What it does in a few words, once the server has one.
    val name: String? = null,
    val state: String? = null
)

// shared/protocol.ts PublicSettings.
@Serializable
data class AppSettings(
    val deploy: Boolean = false,
    val accountLabels: Map<String, String> = emptyMap(),
    val providers: List<ProviderOption> = emptyList(),
    val personalRoot: String = "",
    val defaultProvider: String = "claude",
    val featureUse: Boolean = false,
    val hiddenFeatures: List<String> = emptyList()
)

// shared/protocol.ts ApkVersion, from GET /api/apk/version: versionCode is null when the Mac has no APK built.
@Serializable
data class ApkVersion(
    val versionCode: Long? = null,
    val versionName: String? = null,
    val commit: String? = null,
    val building: Boolean = false
)

// POST /api/feature-use: false when the setting is off on the server.
@Serializable
data class TrackReply(val recorded: Boolean = false)

// GET /api/feature-use: the totals per day and feature, and the same counts split by device
// (phone, web, desktop, unknown); both empty while the setting is off.
@Serializable
data class FeatureUseReply(
    val days: Map<String, Map<String, Int>> = emptyMap(),
    val clients: Map<String, Map<String, Map<String, Int>>> = emptyMap()
)

// shared/protocol.ts ProviderOption: what a new chat can run on; a disabled one says what is missing.
@Serializable
data class ProviderOption(
    val id: String,
    val label: String,
    val modelSet: String = id,
    val enabled: Boolean = true,
    val note: String? = null
)

@Serializable
data class AgentUsage(val tokens: Long = 0, val toolUses: Int = 0, val durationMs: Long = 0)

// shared/protocol.ts LiveChat, the entries of the 'live' message.
@Serializable
data class LiveChat(
    val id: String,
    val title: String = "",
    val cwd: String = "",
    val running: Boolean = false,
    val pending: Int = 0,
    // It has a request you put off until then.
    val later: Long? = null,
    // How many of those come from a build that runs for the night: they ring at its stop time.
    val quiet: Int = 0,
    // Such a build runs, or ran, in the chat itself, so no turn rings before then.
    val quietTurns: Boolean = false,
    val ask: String? = null,
    val request: JsonObject? = null,
    val status: String = "",
    val lastActive: Long = 0,
    val last: String? = null,
    val failed: Boolean = false,
    // Its last turn ended after you last had it on screen, or you marked it as unread.
    val unseen: Boolean = false,
    val sessionId: String? = null,
    val firstSession: String? = null,
    val spawnedBy: String? = null,
    val sideOf: String? = null,
    // It is archived and open to read, so no list has it.
    val archived: Boolean = false,
    val stalled: Boolean = false,
    val model: String? = null,
    val edits: Edits? = null,
    val cost: Double? = null,
    val provider: String? = null,
    val pr: Int? = null,
    val prChecks: String? = null,
    val todos: LiveTodos? = null,
    val run: LiveRun? = null,
    val agents: Int = 0,
    val agentList: List<LiveAgent> = emptyList(),
    // Commands left running in the background that the chat waits for.
    val commands: Int = 0,
    val now: LiveNow? = null,
)

// The chat's first pending request, which the session list can answer without opening the chat.
val LiveChat.asked: Pending? get() = request?.let(::parsePending)

// shared/protocol.ts RestartWait: a chat a pending restart waits on.
@Serializable
data class RestartWait(val id: String, val title: String = "", val why: String = "")

// shared/protocol.ts LiveAgent: a running subagent of a chat.
@Serializable
data class LiveAgent(val id: String, val description: String = "", val type: String = "", val startedAt: Long = 0)

// shared/protocol.ts LiveNow: the agent's last set_status with its detail.
@Serializable
data class LiveNow(val text: String = "", val at: Long = 0, val done: String? = null, val next: List<String>? = null)

// shared/protocol.ts LiveChat.todos: how far Claude's to-do list is, while it has items left.
@Serializable
data class LiveTodos(val done: Int = 0, val total: Int = 0)

// shared/protocol.ts LiveChat.run: the run a chat is on, as the live list carries it.
@Serializable
data class LiveRun(
    val id: String = "",
    val kind: String = "job",
    val state: String = "running",
    val why: String? = null,
    val nextAt: Long? = null,
    val round: Int = 0,
    val needsYou: Boolean = false,
    val progress: String? = null,
    val outcome: String? = null,
    val line: String? = null,
)

// shared/protocol.ts Round and ChatRun, the entries of the 'runs' message.
@Serializable
data class Round(
    val n: Int = 0,
    val at: Long = 0,
    val outcome: String = "",
    val line: String = "",
    val tokens: TurnTokens? = null,
    // The spec task a build's round worked on.
    val task: String? = null
)

// One earlier session of a chat, as /api/chat/subchats returns it.
@Serializable
data class SubChatCommit(val hash: String = "", val subject: String = "")

@Serializable
data class SubChat(
    val sessionId: String,
    val title: String = "",
    val startedAt: Long = 0,
    val round: Round? = null,
    val commit: SubChatCommit? = null
)

// shared/protocol.ts WorkRow: one row of All work of a chat.
@Serializable
data class WorkRow(
    val id: String,
    val kind: String,
    val title: String = "",
    val state: String = "",
    val startedAt: Long = 0,
    val endedAt: Long? = null,
    val chat: String? = null,
    val stop: Boolean = false
)

@Serializable
data class WorkPage(
    val row: WorkRow,
    val command: String? = null,
    val text: String = "",
    val cut: Boolean = false,
    val prompt: String = "",
    val report: String? = null,
    val events: List<ChatEvent> = emptyList(),
    val earlier: Int = 0
)

// shared/protocol.ts RewindPreview: what going back to before a prompt would change. No `files` means they are not
// known, an empty list that none change.
@Serializable
data class RewindPreview(
    val files: List<String>? = null,
    val insertions: Int = 0,
    val deletions: Int = 0,
    val error: String? = null,
    val note: String? = null
)

// shared/protocol.ts SpawnedBuild: one build a chat started, as /api/chat/spawned returns it.
@Serializable
data class SpawnedBuild(
    val chatId: String? = null,
    // The build's run, for Build all and Resume on the card.
    val runId: String? = null,
    val sessionId: String = "",
    val title: String = "",
    val state: String = "spec",
    val done: Int = 0,
    val total: Int = 0,
    val round: String? = null,
    // Why Build all has to wait.
    val waits: String? = null,
    // The full path of the build's spec, for Open spec.
    val spec: String? = null,
    val provider: String? = null,
    // The short model while the build's chat is open.
    val model: String? = null,
    val lastActive: Long? = null,
    // Chats the user typed in after the build, each titled from its first message.
    val continuations: List<Continuation> = emptyList()
)

@Serializable
data class Continuation(val sessionId: String = "", val title: String = "", val lastActive: Long = 0)

@Serializable
data class ChatRun(
    val id: String,
    val kind: String = "job",
    // A build's spec, relative to its folder.
    val spec: String? = null,
    val specAt: Double? = null,
    val setHelpers: Int? = null,
    val sessionId: String = "",
    val chatId: String = "",
    val title: String = "",
    val what: String = "",
    val startedAt: Long = 0,
    val endedAt: Long? = null,
    val state: String = "running",
    val why: String = "",
    val round: Int = 0,
    val nextAt: Long? = null,
    val provider: String? = null,
    val tokens: TurnTokens? = null,
    val rounds: List<Round> = emptyList(),
    val needsYou: Boolean = false,
    val branch: String = "",
    val review: String? = null,
    val pr: String? = null,
    val cwd: String? = null,
    val until: Long? = null,
    val phase: String? = null,
    val pausing: Boolean = false,
    val progress: String? = null,
    val task: String? = null,
    val design: RunDesign? = null,
    // It runs on the build engine, so Hub.engineBuild has all of it.
    val engine: Boolean = false,
    // Your comments on the spec that are not sent, and why Build all waits for them.
    val comments: List<SpecComment> = emptyList(),
    val waits: String? = null
)

@Serializable
data class SpecComment(val about: String = "", val text: String = "")

@Serializable
data class Edits(val add: Int = 0, val del: Int = 0)

@Serializable
data class ModelInfo(
    val value: String,
    val displayName: String = "",
    val description: String = "",
    val efforts: List<String>? = null,
    val defaultEffort: String? = null
)

// shared/protocol.ts Capabilities: what the chat's driver supports; a missing field counts as supported.
@Serializable
data class Capabilities(
    val attachments: Boolean = true,
    val steering: Boolean = true,
    val builds: Boolean = true,
    val rewind: Boolean = true,
    val mcp: Boolean = true,
    val mcpEdit: Boolean = true,
    val connectors: Boolean = true,
    val effort: Boolean = true,
    val stopTask: Boolean = true,
    val subagents: Boolean = true,
    val forkAt: Boolean = true,
    val contextUsage: Boolean = true,
    val addDir: Boolean = true
)

@Serializable
data class Connector(
    val id: String,
    val name: String = id,
    val status: String = "off",
    val enabled: Boolean = false,
    val signInUrl: String? = null,
    val icon: String? = null
)

@Serializable
data class ConnectorGroup(
    val label: String = "",
    val account: String? = null,
    val connectors: List<Connector> = emptyList()
)

@Serializable
data class CommandInfo(val name: String, val description: String = "")

// The memories a chat was told, and since when.
@Serializable
data class ToldAt(val at: Long, val ids: List<String>)

// shared/protocol.ts SessionInfo, the fields the chat screen reads.
@Serializable
data class SessionInfo(
    val runtime: String? = null,
    val id: String = "",
    val sessionId: String? = null,
    val model: String? = null,
    val effort: String? = null,
    val cwd: String = "",
    val running: Boolean = false,
    val permissionMode: String? = null,
    val models: List<ModelInfo> = emptyList(),
    val commands: List<CommandInfo> = emptyList(),
    val context: Long? = null,
    val contextWindow: Long? = null,
    val compacting: Boolean = false,
    val stopping: Boolean = false,
    val pr: Int? = null,
    val mcp: List<McpServer> = emptyList(),
    val told: List<ToldAt> = emptyList(),
    val account: String? = null,
    val accounts: List<String> = emptyList(),
    val usage: PlanUsage? = null,
    val review: Boolean = false,
    val outputStyle: String? = null,
    val provider: String? = null,
    val capabilities: Capabilities = Capabilities(),
    val instructionFiles: List<String> = emptyList(),
    val resumeCommand: String? = null,
    val turn: TurnMeter? = null,
    val contextUsage: ContextUsage? = null,
    val dirs: List<String> = emptyList(),
    val readOnly: Boolean = false,
    // Set while the chat is archived.
    val archived: Archived? = null,
    // The waiting messages stay until Send now, or until a usage limit resets.
    val queueHeld: QueueHeld? = null,
    val plan: SessionPlan? = null,
    val shells: List<BackgroundShell> = emptyList(),
    // Set from going back until the next message.
    val wentBack: WentBack? = null,
)

// shared/protocol.ts wentBack: the message the chat is before now, and how many files changed back.
@Serializable
data class WentBack(val id: String, val text: String, val files: Int)

// shared/protocol.ts BackgroundShell: a command left running in the background, or one that has ended.
@Serializable
data class BackgroundShell(
    val toolUseId: String,
    val label: String = "",
    val startedAt: Long = 0,
    val endedAt: Long? = null,
    val command: String? = null,
    val output: String? = null,
    // It runs until it is stopped, such as a dev server, so the chat does not wait for it.
    val stays: Boolean = false
)

@Serializable
data class QueueHeld(val until: Long? = null)

// until: when the chat is deleted for good, null for one that stays.
@Serializable
data class Archived(val until: Long? = null)

// shared/protocol.ts ContextUsage: the context window by category; kind is used, buffer or free.
@Serializable
data class ContextUsage(val total: Long = 0, val max: Long = 0, val rows: List<ContextUsageRow> = emptyList())

@Serializable
data class ContextUsageRow(val id: String = "", val name: String = "", val tokens: Long = 0, val kind: String = "used")

// shared/protocol.ts TurnMeter: when the running turn began and the output tokens streamed in it so far.
@Serializable
data class TurnMeter(val startedAt: Long = 0, val tokens: Long = 0)

@Serializable
data class UsageWindow(val pct: Double = 0.0)

@Serializable
data class PlanUsage(val fiveHour: UsageWindow? = null, val week: UsageWindow? = null)

data class AskOption(val label: String, val description: String = "", val preview: String? = null)
data class Ask(val question: String, val header: String, val multiSelect: Boolean, val options: List<AskOption>)

// shared/protocol.ts CantUndo: `at` is the place of a part in the command, in the units of a Kotlin string.
data class DangerPart(val at: Int, val text: String)
data class CantUndo(val parts: List<DangerPart>, val says: String)

// shared/protocol.ts PendingRequest.
sealed interface Pending {
    val id: String

    // Put off until then, and the time after which no answer is of use.
    val until: Long?
    val deadline: Long?

    data class Question(
        override val id: String,
        val questions: List<Ask>,
        override val until: Long? = null,
        override val deadline: Long? = null,
    ) : Pending
    data class Permission(
        override val id: String,
        val toolName: String,
        val title: String,
        val detail: String,
        val input: JsonObject,
        val canAlwaysAllow: Boolean,
        val confirmFirst: Boolean,
        val cantUndo: CantUndo? = null,
        override val until: Long? = null,
        override val deadline: Long? = null,
        // For a plan: the chat changed files without asking before it planned. Null from a server that does not know.
        val changes: Boolean? = null,
    ) : Pending {
        // Allow waits until its end was read. Outside its chat it has Open instead of Allow.
        val readFirst get() = confirmFirst || cantUndo != null
    }
}

private fun JsonObject.str(k: String) = this[k]?.let { it as? JsonPrimitive }?.contentOrNull ?: ""
private fun JsonObject.time(k: String) = (this[k] as? JsonPrimitive)?.longOrNull
private fun JsonObject.flag(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull ?: false

private fun parseCantUndo(o: JsonObject) = CantUndo(
    (o["parts"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().map { p ->
        DangerPart((p["at"] as? JsonPrimitive)?.intOrNull ?: 0, p.str("text"))
    },
    o.str("says"),
)

fun parsePending(e: kotlinx.serialization.json.JsonElement): Pending? {
    val o = e as? JsonObject ?: return null
    val id = o.str("id")
    return when (o.str("kind")) {
        "question" -> Pending.Question(
            id,
            (o["questions"] as? JsonArray ?: JsonArray(emptyList())).map { q ->
                val qo = q.jsonObject
                Ask(
                    qo.str("question"),
                    qo.str("header"),
                    qo.flag("multiSelect"),
                    (qo["options"] as? JsonArray ?: JsonArray(emptyList())).map { op ->
                        val oo = op.jsonObject
                        AskOption(oo.str("label"), oo.str("description"), oo.str("preview").ifEmpty { null })
                    },
                )
            },
            o.time("until"),
            o.time("deadline"),
        )
        "permission" -> Pending.Permission(
            id,
            o.str("toolName"),
            o.str("title"),
            o.str("detail"),
            o["input"] as? JsonObject ?: JsonObject(emptyMap()),
            o.flag("canAlwaysAllow"),
            o.flag("confirmFirst"),
            (o["cantUndo"] as? JsonObject)?.let(::parseCantUndo),
            o.time("until"),
            o.time("deadline"),
            (o["changes"] as? JsonPrimitive)?.booleanOrNull,
        )
        else -> null
    }
}

// shared/protocol.ts ServerMessage, only the variants this client acts on.
sealed interface ServerMessage {
    // 'init': state.session.id, state.events (a tail of ROW_WINDOW), state.earlier
    data class Init(
        val chatId: String,
        val events: List<ChatEvent>,
        val earlier: Int,
        val session: SessionInfo? = null,
        val pending: List<Pending> = emptyList(),
    ) : ServerMessage

    // A merge: `commands`, `mcp` and `told` are absent from the payload while unchanged, so `keeps` names the fields
    // to keep.
    data class SessionUpdate(val session: SessionInfo, val keeps: Set<String> = emptySet()) : ServerMessage
    data class PendingAdded(val request: Pending) : ServerMessage
    data class Resolved(val id: String) : ServerMessage
    data class Error(val text: String) : ServerMessage
    data class Event(val event: ChatEvent) : ServerMessage
    data class Append(val id: String, val offset: Int, val text: String) : ServerMessage
    data class Live(val chats: List<LiveChat>) : ServerMessage

    // The marks of a chat's row in the saved list, sent when they change.
    data class Seen(val sessionId: String, val unseen: Boolean, val failed: Boolean) : ServerMessage

    // The sessions of every pinned and every muted chat, sent when one changes.
    data class Pins(val pins: List<String>, val mutes: List<String>) : ServerMessage
    data class Runs(val runs: List<ChatRun>) : ServerMessage
    data class Findings(val review: ReviewFindings) : ServerMessage
    data class FileChanged(val path: String) : ServerMessage

    // A version of a task's sketch is being drawn, was drawn or failed.
    data class Sketch(val card: String, val slug: String, val screen: String) : ServerMessage
    data class PhoneAlarm(val id: String, val time: String, val day: String?, val label: String) : ServerMessage

    // A chat asks which page was open before it.
    data class LookAtPage(val id: String, val chat: String, val picture: Boolean) : ServerMessage

    // waitingOn is null from an older server, which sends no list.
    data class Restarting(val waitingOn: List<RestartWait>?) : ServerMessage
    data class RestartCancelled(val text: String) : ServerMessage

    // A new phone APK is ready on the Mac (server/src/integrations/appUpdate/apkBuild.ts).
    data object AppUpdate : ServerMessage
    data class Other(val type: String) : ServerMessage
}

// ServerMessage types the phone reads as Other on purpose.
// shared/protocolParity.test.ts checks these plus the branches below equal shared/protocol.ts ServerMessage.
internal val IGNORED = setOf("attention", "status", "open_file")

fun parseMessage(data: String): ServerMessage {
    val o = protocolJson.parseToJsonElement(data).jsonObject
    return when (val type = o["type"]?.jsonPrimitive?.contentOrNull ?: "") {
        "init" -> {
            val state = o["state"]!!.jsonObject
            val chatId = state["session"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull ?: ""
            val session = state["session"]?.let {
                runCatching {
                    protocolJson.decodeFromJsonElement(
                        SessionInfo.serializer(),
                        it
                    )
                }.getOrNull()
            }
            val pending = (state["pending"] as? JsonArray)?.mapNotNull { parsePending(it) } ?: emptyList()
            ServerMessage.Init(
                chatId,
                events(state),
                state["earlier"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
                session,
                pending
            )
        }
        "session" -> o["session"]!!.jsonObject.let { s ->
            ServerMessage.SessionUpdate(
                protocolJson.decodeFromJsonElement(SessionInfo.serializer(), s),
                setOf("commands", "mcp", "told").filter { it !in s }.toSet()
            )
        }
        "pending" -> parsePending(o["request"]!!)?.let { ServerMessage.PendingAdded(it) } ?: ServerMessage.Other(type)
        "resolved" -> ServerMessage.Resolved(o["id"]!!.jsonPrimitive.content)
        "error" -> ServerMessage.Error(o["text"]?.jsonPrimitive?.contentOrNull ?: "")
        "event" -> ServerMessage.Event(protocolJson.decodeFromJsonElement(ChatEvent.serializer(), o["event"]!!))
        "append" -> ServerMessage.Append(
            o["id"]!!.jsonPrimitive.content,
            o["offset"]!!.jsonPrimitive.content.toInt(),
            o["text"]!!.jsonPrimitive.content,
        )
        "live" -> ServerMessage.Live(
            o["chats"]!!.let { protocolJson.decodeFromJsonElement(ListSerializer(LiveChat.serializer()), it) },
        )
        "seen" -> ServerMessage.Seen(o["sessionId"]!!.jsonPrimitive.content, o.flag("unseen"), o.flag("failed"))
        "pins" -> ServerMessage.Pins(o.strings("pins"), o.strings("mutes"))
        "runs" -> ServerMessage.Runs(
            protocolJson.decodeFromJsonElement(ListSerializer(ChatRun.serializer()), o["runs"]!!)
        )
        "findings" -> ServerMessage.Findings(
            protocolJson.decodeFromJsonElement(ReviewFindings.serializer(), o["review"]!!)
        )
        "sketch" -> ServerMessage.Sketch(
            o["card"]!!.jsonPrimitive.content,
            o["slug"]!!.jsonPrimitive.content,
            o["screen"]!!.jsonPrimitive.content
        )
        "file_changed" -> ServerMessage.FileChanged(o["path"]!!.jsonPrimitive.content)
        "phone_alarm" -> ServerMessage.PhoneAlarm(
            o["id"]!!.jsonPrimitive.content,
            o["time"]!!.jsonPrimitive.content,
            o["day"]?.jsonPrimitive?.contentOrNull,
            o["label"]?.jsonPrimitive?.contentOrNull ?: ""
        )
        "look_at_page" -> lookAtPage(o)
        "restarting" -> ServerMessage.Restarting(
            o["waitingOn"]?.takeIf { it is JsonArray }?.let {
                protocolJson.decodeFromJsonElement(
                    ListSerializer(RestartWait.serializer()),
                    it
                )
            }
        )
        "restart_cancelled" -> ServerMessage.RestartCancelled(o["text"]?.jsonPrimitive?.contentOrNull ?: "")
        "app_update" -> ServerMessage.AppUpdate
        in IGNORED -> ServerMessage.Other(type)
        else -> ServerMessage.Other(type)
    }
}

private fun lookAtPage(o: JsonObject) = ServerMessage.LookAtPage(
    o["id"]!!.jsonPrimitive.content,
    o["chat"]!!.jsonPrimitive.content,
    o.flag("picture")
)

private fun JsonObject.strings(name: String) = getValue(name).jsonArray.map { it.jsonPrimitive.content }

private fun events(state: JsonObject): List<ChatEvent> =
    state["events"]?.let { protocolJson.decodeFromJsonElement(ListSerializer(ChatEvent.serializer()), it) }
        ?: emptyList()

// An older part of a chat, and how many events are before and after it.
data class ChatPart(val events: List<ChatEvent>, val earlier: Int, val later: Int)

fun parsePart(body: String): ChatPart {
    val o = protocolJson.parseToJsonElement(body).jsonObject
    val (events, earlier) = parseEarlier(body)
    return ChatPart(events, earlier, o["later"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0)
}

// A message of the whole chat with every word of a search, and a line of it. who: "user" or "assistant".
@Serializable
data class FindHit(val id: String, val who: String, val text: String, val at: Long = 0)

// The first message of a day.
@Serializable
data class ChatDay(val id: String, val at: Long = 0)

fun parseEarlier(body: String): Pair<List<ChatEvent>, Int> {
    val o = protocolJson.parseToJsonElement(body).jsonObject
    return Pair(events(o), o["earlier"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0)
}

// The session a page of a task's events is of.
fun sessionOf(body: String): String? =
    protocolJson.parseToJsonElement(body).jsonObject["session"]?.jsonPrimitive?.contentOrNull

// The event with streamed text added, or null when the append does not fit it.
fun appendTo(ev: ChatEvent, offset: Int, text: String): ChatEvent? {
    if (ev.kind != "assistant" || offset > ev.text.length) return null
    val add = text.substring(minOf(text.length, ev.text.length - offset))
    return if (add.isEmpty()) null else ev.copy(text = ev.text + add)
}

// shared/protocol.ts ClientMessage 'prompt' | 'queue' | 'view' as the JSON the app posts to /api/cmd.
fun viewCmd(id: String) = """{"type":"view","id":${quote(id)}}"""

// A message sent while Claude runs is queued for its next step, otherwise it is a prompt.
fun promptCmd(text: String, running: Boolean, id: String, voice: Boolean = false) =
    buildJsonObject {
        put(
            "type",
            if (running) "queue" else "prompt"
        )
        put("text", text)
        put("id", id)
        if (voice) put("voice", true)
    }.toString()

private fun quote(s: String) = kotlinx.serialization.json.JsonPrimitive(s).toString()

private fun cmd(type: String, build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit = {}) =
    buildJsonObject {
        put("type", type)
        build()
    }.toString()

fun steerCmd(text: String, id: String) = cmd("steer") {
    put("text", text)
    put("id", id)
}
fun interruptCmd() = cmd("interrupt")
fun retryCmd() = cmd("retry")
fun runCmd(run: String, op: String) = cmd("run") {
    put("run", run)
    put("op", op)
}

// Your unsent comments on a build's spec, by paragraph. The server keeps them, or sends them to the build's chat.
fun commentsCmd(run: String, comments: Map<String, String>, send: Boolean = false) = cmd("comments") {
    put("run", run)
    put(
        "comments",
        JsonArray(
            comments.map { (about, text) ->
                buildJsonObject {
                    put("about", about)
                    put("text", text)
                }
            }
        )
    )
    if (send) put("send", true)
}

// note is the reason that goes with a refusal.
// read: it was read to its end, without which one that can't be undone is not allowed.
fun permissionCmd(
    id: String,
    allow: Boolean,
    always: Boolean = false,
    note: String = "",
    read: Boolean = false,
    changes: Boolean? = null
) = cmd("permission") {
    put("id", id)
    put("allow", allow)
    if (always) put("always", true)
    if (!allow && note.isNotBlank()) put("note", note.trim())
    if (allow && read) put("read", true)
    if (allow && changes != null) put("changes", changes)
}
fun answerCmd(id: String, answers: Map<String, String>) = cmd("answer") {
    put("id", id)
    put("answers", buildJsonObject { answers.forEach { (k, v) -> put(k, v) } })
}
fun laterCmd(id: String, until: Long) = cmd("later") {
    put("id", id)
    put("until", until)
}
fun allowBlockedCmd(id: String) = cmd("allow_blocked") { put("id", id) }
fun sendNowCmd(id: String) = cmd("send_now") { put("id", id) }
fun unqueueAllCmd(ids: List<String>) = cmd("unqueue_all") { put("ids", JsonArray(ids.map(::JsonPrimitive))) }
fun requeueCmd(ids: List<String>) = cmd("requeue") { put("ids", JsonArray(ids.map(::JsonPrimitive))) }
fun changeQueuedCmd(id: String, text: String) = cmd("change_queued") {
    put("id", id)
    put("text", text)
}
fun setModelCmd(model: String) = cmd("set_model") { put("model", model) }
fun setEffortCmd(effort: String) = cmd("set_effort") { put("effort", effort) }
fun setOutputStyleCmd(style: String) = cmd("set_output_style") { put("style", style) }
fun usageCmd() = cmd("usage")
fun contextUsageCmd() = cmd("context_usage")
fun setAccountCmd(account: String) = cmd("set_account") { put("account", account) }
fun setModeCmd(mode: String) = cmd("set_permission_mode") { put("mode", mode) }
fun setReviewCmd(on: Boolean) = cmd("set_review") { put("on", on) }
fun setDirsCmd(dirs: List<String>) = cmd("set_dirs") { put("dirs", JsonArray(dirs.map { JsonPrimitive(it) })) }
fun reviewCmd(id: String, action: String, file: String? = null, hunk: Int? = null) = cmd(
    "review"
) {
    put("id", id)
    put("action", action)
    if (file != null) put("file", file)
    if (hunk != null) put("hunk", hunk)
}
fun newSessionCmd(
    profile: String? = null,
    cwd: String? = null,
    model: String? = null,
    fork: String? = null,
    provider: String? = null,
    text: String? = null,
    upTo: String? = null,
    id: String? = null,
    how: StartHow? = null
) = cmd("new_session") {
    val texts = listOf(
        "profile" to profile,
        "upTo" to upTo,
        "cwd" to cwd,
        "model" to model,
        "fork" to fork,
        "provider" to provider,
        "text" to text,
        "id" to id
    )
    for ((key, value) in texts) if (value != null) put(key, value)
    if (how != null) put("how", protocolJson.encodeToJsonElement(StartHow.serializer(), how))
}
fun phoneAlarmResultCmd(
    id: String,
    ok: Boolean,
    notified: Boolean = false,
    weekday: String? = null,
    error: String? = null
) = cmd(
    "phone_alarm_result"
) {
    put(
        "id",
        id
    )
    put(
        "ok",
        ok
    )
    if (notified) {
        put(
            "notified",
            true
        )
    }
    if (weekday != null) put("weekday", weekday)
    if (error != null) put("error", error)
}

// note says why there is no picture.
fun lookAtPageResultCmd(id: String, page: String, text: String, note: String?) = cmd("look_at_page_result") {
    put("id", id)
    put("page", page)
    put("text", text)
    if (note != null) put("note", note)
}
fun closeCmd(id: String) = cmd("close") { put("id", id) }
fun openSessionCmd(sessionId: String) = cmd("open_session") { put("sessionId", sessionId) }
fun rewindCmd(id: String) = cmd("rewind") { put("id", id) }
fun undoRewindCmd() = cmd("undo_rewind") {}

// over: the files changed since the undo that may be written over.
fun bringBackCmd(id: String, over: List<String>) = cmd("bring_back") {
    put("id", id)
    put("over", JsonArray(over.map(::JsonPrimitive)))
}
fun stopTaskCmd(toolUseId: String) = cmd("stop_task") { put("toolUseId", toolUseId) }
