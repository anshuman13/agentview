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
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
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
import java.time.ZoneId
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

    suspend fun mutes() = list("/api/sessions/mutes", String.serializer())

    suspend fun resolvedQuestions() = list("/api/questions/resolved", String.serializer())
    suspend fun resolveQuestion(
        key: String
    ) { call(url("/api/questions/resolved?key=${enc(key)}").post("".toRequestBody())) }

    suspend fun markSeen(sessionId: String) {
        call(url("/api/sessions/seen?id=${enc(sessionId)}").post("".toRequestBody()))
    }
    suspend fun pin(sessionId: String, on: Boolean) {
        keep("pins", sessionId, on)
    }
    suspend fun mute(sessionId: String, on: Boolean) {
        keep("mutes", sessionId, on)
    }
    private suspend fun keep(list: String, sessionId: String, on: Boolean) {
        val req = url("/api/sessions/$list?id=${enc(sessionId)}")
        call(if (on) req.post("".toRequestBody()) else req.delete())
    }

    suspend fun rename(sessionId: String, title: String) {
        val body = buildJsonObject { put("title", title) }.toString().toRequestBody(json)
        call(url("/api/sessions/rename?id=${enc(sessionId)}").post(body))
    }

    // only takes one build and leaves the chat that started it.
    suspend fun archive(sessionId: String, only: Boolean) {
        call(url("/api/sessions?id=${enc(sessionId)}&archive${if (only) "&only" else ""}").delete())
    }

    // undo: right after Archive, so the chat goes back to its place, where a restored one comes first.
    suspend fun restore(sessionId: String, undo: Boolean = false) {
        call(url("/api/sessions/restore?id=${enc(sessionId)}${if (undo) "&undo=1" else ""}").post("".toRequestBody()))
    }

    suspend fun bin() = list("/api/sessions/bin", BinnedSession.serializer())

    // The names of those with work that is not merged; without ids of every archived one.
    suspend fun unmerged(ids: List<String>?): List<String> {
        val some = ids?.let { url("/api/sessions/bin").post(binOf("unmerged", it)) }
        val body = call(some ?: url("/api/sessions/unmerged"), long).decodeToString()
        return protocolJson.decodeFromString(ListSerializer(BinnedSession.serializer()), body).map { it.title }
    }

    suspend fun restoreChats(ids: List<String>) { call(url("/api/sessions/bin").post(binOf("restore", ids)), long) }

    // For good; without ids every archived one. unmerged: also those with work that is not merged.
    suspend fun deleteChats(ids: List<String>?, unmerged: Boolean) {
        val req = if (ids == null) {
            url("/api/sessions/bin${if (unmerged) "?unmerged=1" else ""}").delete()
        } else {
            url("/api/sessions/bin").post(binOf("delete", ids, unmerged))
        }
        call(req, long)
    }

    private fun binOf(op: String, ids: List<String>, unmerged: Boolean = false) = buildJsonObject {
        put("op", op)
        putJsonArray("ids") { ids.forEach { add(it) } }
        if (unmerged) put("unmerged", true)
    }.toString().toRequestBody(json)

    // The assistant hub's rows are pulled by version and pushed as per-column changes.
    suspend fun assistantChanges(
        since: Long,
        full: Boolean
    ): String = call(url("/api/assistant/changes?since=$since" + if (full) "&full=1" else "")).decodeToString()
    suspend fun assistantSync(
        body: String
    ): String = call(url("/api/assistant/sync").post(body.toRequestBody(json))).decodeToString()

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

    // The message with those around it, or those after it.
    suspend fun around(chat: String, id: String): ChatPart = part(chat, "around", id)
    suspend fun after(chat: String, id: String): ChatPart = part(chat, "after", id)

    private suspend fun part(chat: String, which: String, id: String) =
        parsePart(call(url("/api/chat/events?chat=${enc(chat)}&$which=${enc(id)}")).decodeToString())

    // The messages of the whole chat with every word of the query, oldest first.
    suspend fun findInChat(chat: String, query: String) =
        list("/api/chat/find?chat=${enc(chat)}&q=${enc(query)}", FindHit.serializer())

    // The first message of each day here, newest day first.
    suspend fun chatDays(chat: String) =
        list("/api/chat/days?chat=${enc(chat)}&zone=${enc(ZoneId.systemDefault().id)}", ChatDay.serializer())

    // Every agent, command and side chat of an open chat.
    suspend fun work(chat: String) = list("/api/chat/work?chat=${enc(chat)}", WorkRow.serializer())

    suspend fun workPage(chat: String, id: String, before: String = ""): WorkPage = protocolJson.decodeFromString(
        WorkPage.serializer(),
        call(url("/api/chat/work/page?chat=${enc(chat)}&id=${enc(id)}&before=${enc(before)}")).decodeToString()
    )

    // All that a step printed, null when it is gone. chat: an open chat, or the session of a saved one.
    suspend fun output(chat: String, step: String): String? = protocolJson.parseToJsonElement(
        call(url("/api/chat/output?chat=${enc(chat)}&id=${enc(step)}")).decodeToString()
    ).jsonObject["text"]?.jsonPrimitive?.contentOrNull

    suspend fun rewindPreview(chat: String, id: String): RewindPreview =
        protocolJson.decodeFromString(
            RewindPreview.serializer(),
            call(url("/api/rewind/preview?chat=${enc(chat)}&id=${enc(id)}")).decodeToString()
        )

    // The files that changed since the changes of a review were undone.
    suspend fun changedSince(chat: String, review: String): List<String> = protocolJson.parseToJsonElement(
        call(url("/api/review/changed?chat=${enc(chat)}&id=${enc(review)}")).decodeToString()
    ).jsonObject.getValue("files").jsonArray.map { it.jsonPrimitive.content }

    suspend fun spawnedBuilds(session: String) = list(
        "/api/chat/spawned?session=${enc(session)}",
        SpawnedBuild.serializer()
    )
    suspend fun subChats(session: String, all: Boolean = false) = list(
        "/api/chat/subchats?session=${enc(session)}" + if (all) "&all=1" else "",
        SubChat.serializer()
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
