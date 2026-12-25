package no.pradhan.agentview.nativeapp.net

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.NoticeRemote
import no.pradhan.agentview.nativeapp.chat.ROW_WINDOW
import no.pradhan.agentview.nativeapp.codex.AssistantRemote
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.net.URLEncoder
import java.util.Base64

// until is when the usage limit that caused it ends, reason the server's own word for why.
class ApiError(message: String, val code: Int = 0, val until: Long? = null, val reason: String? = null) :
    Exception(message)

suspend fun <T> attempt(block: suspend () -> T): Result<T> =
    runCatching { block() }.onFailure { if (it is CancellationException) throw it }

fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

fun chatScoped(path: String, chat: String) =
    if (chat.isEmpty()) path else path + (if ('?' in path) "&" else "?") + "chat=${enc(chat)}"

// The REST routes of server/src/http/routes.ts that the chat screens read and write.
// One client for the whole app, so its connections and threads are shared; callers that need other timeouts use
// newBuilder().
val sharedHttp: OkHttpClient by lazy { OkHttpClient() }

// Where a phone registers for pushes: on a Mac, on Mordin through a Mac, and on Mordin itself.
const val PUSH_PATH = "/api/push"
const val MORDIN_PUSH_PATH = "/api/assistant/push"
const val HUB_PUSH_PATH = "/push"

class Api(
    private val origin: () -> String,
    private val http: OkHttpClient = sharedHttp
) : AssistantRemote, NoticeRemote {
    private val quick = http.newBuilder().readTimeout(QUICK_TIMEOUT_S, java.util.concurrent.TimeUnit.SECONDS).build()
    private val slow = http.newBuilder().readTimeout(SLOW_TIMEOUT_S, java.util.concurrent.TimeUnit.SECONDS).build()
    private val long = http.newBuilder().readTimeout(LONG_TIMEOUT_S, java.util.concurrent.TimeUnit.SECONDS).build()

    private suspend fun call(req: Request.Builder, client: OkHttpClient = http): ByteArray = withContext(
        Dispatchers.IO
    ) {
        client.newCall(req.build()).execute().use { r ->
            val body = r.body.bytes()
            if (!r.isSuccessful) {
                val said = runCatching { protocolJson.parseToJsonElement(body.decodeToString()).jsonObject }.getOrNull()
                val msg = (said?.get("error") as? JsonPrimitive)?.contentOrNull
                val until = (said?.get("until") as? JsonPrimitive)?.longOrNull
                val reason = (said?.get("reason") as? JsonPrimitive)?.contentOrNull
                throw ApiError(msg ?: "Server said ${r.code}", r.code, until, reason)
            }
            body
        }
    }

    private fun url(path: String) = Request.Builder().url(origin() + path)
    private val json = "application/json".toMediaType()

    private suspend fun <T> list(path: String, ser: KSerializer<T>) = protocolJson.decodeFromString(
        ListSerializer(ser),
        call(url(path)).decodeToString()
    )

    suspend fun setDefaultProvider(id: String) {
        call(url("/api/settings").post(buildJsonObject { put("defaultProvider", id) }.toString().toRequestBody(json)))
    }

    suspend fun setFeatureUse(on: Boolean) = protocolJson.decodeFromString(
        AppSettings.serializer(),
        call(
            url(
                "/api/settings"
            ).post(
                buildJsonObject {
                    put("featureUse", on)
                }.toString().toRequestBody(json)
            )
        ).decodeToString()
    ).featureUse
    suspend fun trackFeature(
        id: String
    ) = protocolJson.decodeFromString(
        TrackReply.serializer(),
        call(
            url("/api/feature-use").post(
                buildJsonObject {
                    put("id", id)
                    put("client", "phone")
                }.toString().toRequestBody(json)
            )
        ).decodeToString()
    ).recorded
    suspend fun setHiddenFeatures(
        ids: List<String>
    ) = protocolJson.decodeFromString(
        AppSettings.serializer(),
        call(
            url("/api/settings").post(
                buildJsonObject {
                    put("hiddenFeatures", JsonArray(ids.map(::JsonPrimitive)))
                }.toString().toRequestBody(json)
            )
        ).decodeToString()
    ).hiddenFeatures
    suspend fun featureUse() = protocolJson.decodeFromString(
        FeatureUseReply.serializer(),
        call(url("/api/feature-use")).decodeToString()
    )

    suspend fun routerSettings(refresh: Boolean) =
        get(if (refresh) "/api/openrouter/native?refresh=1" else "/api/openrouter/native")

    suspend fun saveRouterSettings(patch: String) = post("/api/openrouter/native", patch)

    suspend fun settings() = protocolJson.decodeFromString(
        AppSettings.serializer(),
        call(url("/api/settings")).decodeToString()
    )

    // The phone APK the Mac serves (server/src/http/openRoutes.ts), for the in-app update banner.
    suspend fun apkVersion() = protocolJson.decodeFromString(
        ApkVersion.serializer(),
        call(url("/api/apk/version"), quick).decodeToString()
    )

    suspend fun sessions() = list("/api/sessions", SavedSession.serializer())
    suspend fun repos() = list("/api/repos", Repo.serializer())
    suspend fun worktrees() = list("/api/worktrees", Worktree.serializer())
    suspend fun pins() = list("/api/sessions/pins", String.serializer())

    suspend fun resolvedQuestions() = list("/api/questions/resolved", String.serializer())
    suspend fun resolveQuestion(
        key: String
    ) { call(url("/api/questions/resolved?key=${enc(key)}").post("".toRequestBody())) }

    suspend fun markSeen(sessionId: String, unread: Boolean = false) {
        call(url("/api/sessions/seen?id=${enc(sessionId)}${if (unread) "&unread=1" else ""}").post("".toRequestBody()))
    }
    suspend fun pin(sessionId: String, on: Boolean) {
        val req = url("/api/sessions/pins?id=${enc(sessionId)}")
        call(if (on) req.post("".toRequestBody()) else req.delete())
    }

    suspend fun rename(sessionId: String, title: String) {
        val body = buildJsonObject { put("title", title) }.toString().toRequestBody(json)
        call(url("/api/sessions/rename?id=${enc(sessionId)}").post(body))
    }

    suspend fun archive(sessionId: String) { call(url("/api/sessions?id=${enc(sessionId)}&archive").delete()) }

    suspend fun archiveBuild(
        sessionId: String
    ) { call(url("/api/sessions?id=${enc(sessionId)}&archive&only").delete()) }

    suspend fun deleteChat(sessionId: String) { call(url("/api/sessions?id=${enc(sessionId)}&purge").delete()) }

    suspend fun restore(sessionId: String) {
        call(url("/api/sessions/restore?id=${enc(sessionId)}").post("".toRequestBody()))
    }

    suspend fun bin() = list("/api/sessions/bin", BinnedSession.serializer())

    suspend fun emptyBin() { call(url("/api/sessions/bin").delete()) }

    // The assistant hub's rows are pulled by version and pushed as per-column changes.
    suspend fun assistantChanges(
        since: Long,
        full: Boolean
    ): String = call(url("/api/assistant/changes?since=$since" + if (full) "&full=1" else "")).decodeToString()
    suspend fun assistantSync(
        body: String
    ): String = call(url("/api/assistant/sync").post(body.toRequestBody(json))).decodeToString()
    suspend fun parseTask(
        body: String
    ): String = call(url("/api/assistant/parse").post(body.toRequestBody(json)), quick).decodeToString()

    override suspend fun autopilot(patch: String?): String = call(
        url("/api/assistant/autopilot").let { if (patch == null) it else it.post(patch.toRequestBody(json)) }
    ).decodeToString()

    override suspend fun leaveReply(id: String): String =
        call(url("/api/assistant/autopilot/leave?id=${enc(id)}").post("".toRequestBody())).decodeToString()

    override suspend fun replyHistory(
        who: String
    ): String = call(url("/api/assistant/history?who=${enc(who)}")).decodeToString()

    override suspend fun sendReply(id: String, edited: Boolean, text: String?): String {
        val body = buildJsonObject { if (text != null) put("text", text) }.toString().toRequestBody(json)
        return call(
            url("/api/assistant/slack/reply?id=${enc(id)}" + if (edited) "&edited=1" else "").post(body),
            slow
        ).decodeToString()
    }

    override suspend fun askFirst(id: String, text: String): String {
        val body = buildJsonObject { put("text", text) }.toString().toRequestBody(json)
        return call(url("/api/assistant/slack/ask?id=${enc(id)}").post(body), slow).decodeToString()
    }

    override suspend fun sendMail(profile: String, id: String, text: String): String {
        val body = buildJsonObject {
            put("profile", profile)
            put("id", id)
            put("text", text)
        }
        return call(url("/api/assistant/gmail/reply").post(body.toString().toRequestBody(json)), long).decodeToString()
    }

    // Where the hub has it, for an answer to a job.
    suspend fun jobPhoto(file: File, mime: String): String {
        val body = withContext(Dispatchers.IO) {
            buildJsonObject {
                put("mime", mime)
                put("data", Base64.getEncoder().encodeToString(file.readBytes()))
            }.toString()
        }
        val answer = call(url("/api/assistant/photo").post(body.toRequestBody(json)), slow).decodeToString()
        return protocolJson.parseToJsonElement(answer).jsonObject["name"]!!.jsonPrimitive.content
    }

    suspend fun changeDraft(profile: String, id: String, draft: String, text: String): String {
        val body = buildJsonObject {
            put("profile", profile)
            put("id", id)
            put("draft", draft)
            put("text", text)
        }
        return call(url("/api/assistant/draft/change").post(body.toString().toRequestBody(json)), slow).decodeToString()
    }

    override suspend fun skipAsk(id: String) {
        call(url("/api/assistant/slack/skip?id=${enc(id)}").post("".toRequestBody()))
    }

    suspend fun readTranscript(profile: String, id: String, instructions: String? = null): Int {
        val body = buildJsonObject {
            put("profile", profile)
            put("id", id)
            if (instructions != null) put("instructions", instructions)
        }.toString().toRequestBody(json)
        val saved = protocolJson.parseToJsonElement(
            call(url("/api/assistant/transcripts").post(body), long).decodeToString()
        ).jsonObject["saved"]
        return saved?.jsonPrimitive?.intOrNull ?: 0
    }

    suspend fun earlier(chat: String, before: String, limit: Int = ROW_WINDOW): Pair<List<ChatEvent>, Int> =
        parseEarlier(
            call(url("/api/chat/events?chat=${enc(chat)}&before=${enc(before)}&limit=$limit")).decodeToString()
        )

    suspend fun rewindPreview(chat: String, id: String): RewindPreview =
        protocolJson.decodeFromString(
            RewindPreview.serializer(),
            call(url("/api/rewind/preview?chat=${enc(chat)}&id=${enc(id)}")).decodeToString()
        )

    suspend fun spawnedBuilds(session: String) = list(
        "/api/chat/spawned?session=${enc(session)}",
        SpawnedBuild.serializer()
    )
    suspend fun subChats(session: String, all: Boolean = false) = list(
        "/api/chat/subchats?session=${enc(session)}" + if (all) "&all=1" else "",
        SubChat.serializer()
    )
    suspend fun subChatEvents(session: String, before: String = "", limit: Int = 150): Pair<List<ChatEvent>, Int> =
        parseEarlier(
            call(
                url("/api/chat/subchat-events?session=${enc(session)}&before=${enc(before)}&limit=$limit")
            ).decodeToString()
        )

    suspend fun paste(name: String, mime: String, bytes: ByteArray): String {
        val body = call(url("/api/paste?name=${enc(name)}").post(bytes.toRequestBody(mime.toMediaType())))
        return pathIn(body.decodeToString())
    }

    // From the phone's storage as it goes, so a large file does not fill the memory.
    suspend fun paste(name: String, mime: String, file: File): String =
        pathIn(postFile("/api/paste?name=${enc(name)}", mime, file))

    private fun pathIn(body: String) =
        protocolJson.parseToJsonElement(body).jsonObject["path"]!!.jsonPrimitive.content

    suspend fun postFile(path: String, mime: String, file: File): String =
        call(url(path).post(file.asRequestBody(mime.toMediaType())), slow).decodeToString()

    suspend fun bytes(path: String): ByteArray = call(url(path))
    suspend fun postBytes(
        path: String,
        mime: String,
        bytes: ByteArray,
        slow: Boolean = false
    ): String = call(
        url(path).post(bytes.toRequestBody(mime.toMediaType())),
        if (slow) this.slow else http
    ).decodeToString()
    fun link(path: String) = origin() + path

    suspend fun image(chat: String, path: String): ByteArray = call(
        url("/api/image?chat=${enc(chat)}&path=${enc(path)}")
    )

    private fun scoped(path: String, chat: String) = chatScoped(path, chat)

    // slow: the route runs an IB query on the mini, which may take a few minutes.
    suspend fun get(
        path: String,
        chat: String = "",
        slow: Boolean = false
    ): String = call(url(scoped(path, chat)), if (slow) long else http).decodeToString()
    suspend fun post(
        path: String,
        body: String,
        chat: String = "",
        slow: Boolean = false
    ): String = call(url(scoped(path, chat)).post(body.toRequestBody(json)), if (slow) long else http).decodeToString()
    suspend fun delete(
        path: String,
        chat: String = ""
    ): String = call(url(scoped(path, chat)).delete()).decodeToString()
    suspend fun put(
        path: String,
        body: String,
        chat: String = ""
    ): String = call(url(scoped(path, chat)).put(body.toRequestBody("text/plain".toMediaType()))).decodeToString()

    override suspend fun pending(chat: String): List<Pending> {
        val state = protocolJson.parseToJsonElement(get("/api/state?limit=0", chat)).jsonObject
        val pending = state["pending"] as? kotlinx.serialization.json.JsonArray
        return pending?.mapNotNull { parsePending(it) } ?: emptyList()
    }

    override suspend fun send(chat: String, body: String) {
        post("/api/cmd?cid=${enc(java.util.UUID.randomUUID().toString())}&client=phone", body, chat)
    }
}

private const val BUILD_POLL_MS = 30_000L
private const val QUICK_TIMEOUT_S = 20L
private const val SLOW_TIMEOUT_S = 120L
private const val LONG_TIMEOUT_S = 300L

suspend fun pollBuilds(api: Api, session: String, again: Boolean, show: (List<SpawnedBuild>) -> Unit) {
    while (true) {
        attempt { api.spawnedBuilds(session) }.onSuccess(show)
        if (!again) break
        delay(BUILD_POLL_MS)
    }
}
