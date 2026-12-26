package no.pradhan.agentview.nativeapp.net

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.chat.CACHED_CHATS
import no.pradhan.agentview.nativeapp.chat.RecentChats
import no.pradhan.agentview.nativeapp.chat.composer.rememberPrompt
import java.io.File
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException

const val MAX_DRAFTS = 30
const val MAX_CHAT_BYTES = 200_000
const val MAX_OUTBOX = 50
const val NOT_CONNECTED = "Not connected, that did not reach the server"

interface KeyValue {
    fun get(key: String): String?
    fun put(key: String, value: String?)
}

class PrefsKeyValue(private val prefs: SharedPreferences) : KeyValue {
    override fun get(key: String) = prefs.getString(key, null)
    override fun put(
        key: String,
        value: String?
    ) { prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply() }
}

// A stored value this build cannot decode starts empty, but the raw text is kept under "<key>.bad" first, so the next
// write does not destroy what the user had queued or typed.
fun <T> KeyValue.decodeOrKeep(key: String, serializer: KSerializer<T>, empty: T): T {
    val raw = get(key) ?: return empty
    return runCatching { protocolJson.decodeFromString(serializer, raw) }.getOrElse {
        if (get("$key.bad") == null) put("$key.bad", raw)
        empty
    }
}

// Unsent composer text per chat, kept across restarts; the oldest drafts go first.
class Drafts(private val kv: KeyValue) {
    private val serializer = MapSerializer(String.serializer(), String.serializer())
    private val map = LinkedHashMap<String, String>(
        kv.decodeOrKeep("drafts", serializer, emptyMap())
    )

    fun get(chat: String) = map[chat] ?: ""

    fun set(chat: String, text: String) {
        map.remove(chat)
        if (text.isNotEmpty()) map[chat] = text
        while (map.size > MAX_DRAFTS) map.remove(map.keys.first())
        kv.put("drafts", protocolJson.encodeToString(serializer, map))
    }
}

// The prompts sent from any chat on this phone, oldest first, like the web's Saved prompts.
class SavedPrompts(private val kv: KeyValue) {
    private val serializer = ListSerializer(String.serializer())
    val items = MutableStateFlow(
        kv.decodeOrKeep("prompts", serializer, emptyList())
    )

    fun add(text: String) {
        items.value = rememberPrompt(text, items.value)
        kv.put("prompts", protocolJson.encodeToString(serializer, items.value))
    }
}

fun draftSnippet(text: String, max: Int = 40): String? {
    val line = text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: return null
    return if (line.length > max) line.take(max - 1).trimEnd() + "…" else line
}

// A copy on the phone of a file that goes with its words. `saved` is where the Mac has it, since `savedAt`.
@Serializable
data class KeptFile(
    val name: String,
    val mime: String,
    val path: String,
    val saved: String = "",
    val savedAt: Long = 0
)

@Serializable
data class Queued(
    val id: String,
    val chat: String,
    val text: String,
    val steer: Boolean = false,
    val at: Long = 0,
    val voice: Boolean = false,
    // The address of the Mac it was written for, the only one it is sent to.
    val mac: String = "",
    val files: List<KeptFile> = emptyList(),
    // From another app's Share: it also goes while this app is closed.
    val shared: Boolean = false
)

// Why a queued prompt was not sent; refused means the server answered with an error that a retry will not change.
data class SendFailure(val text: String, val refused: Boolean = false) {
    val notice get() = if (refused) "Not sent: $text" else text
}

private const val FIRST_CLIENT_ERROR = 400
private const val LAST_CLIENT_ERROR = 499
private const val REQUEST_TIMEOUT = 408
private const val TOO_MANY_REQUESTS = 429

// A 4xx answer other than a timeout or rate limit: sending the same command again gets the same answer.
fun refusedStatus(code: Int) = code in FIRST_CLIENT_ERROR..LAST_CLIENT_ERROR && code != REQUEST_TIMEOUT &&
    code != TOO_MANY_REQUESTS

// What a failed send tells the user: the server's own error, "Not connected" only when the request never reached it,
// and any other error's text. A cancelled scope is not a failure, so it is thrown on.
fun sendFailure(e: Throwable): SendFailure = when (e) {
    is CancellationException -> throw e
    is ApiError -> SendFailure(e.message ?: "Server said ${e.code}", refusedStatus(e.code))
    is IOException -> SendFailure(NOT_CONNECTED)
    else -> SendFailure(e.message ?: e.javaClass.simpleName)
}

// Prompts typed while the socket was down, kept on disk and sent in order once their own Mac is back. Those an older
// build kept name no Mac, so they get `mac`, the one in use.
class Outbox(private val kv: KeyValue, mac: String = "") {
    private val serializer = ListSerializer(Queued.serializer())
    val items = MutableStateFlow(
        kv.decodeOrKeep("outbox", serializer, emptyList()).map { if (it.mac.isEmpty()) it.copy(mac = mac) else it }
    )
    private val lock = Mutex()

    init { if (items.value.isNotEmpty()) save() }

    private fun save() = kv.put("outbox", protocolJson.encodeToString(serializer, items.value))

    private fun oldest(mac: String) = items.value.firstOrNull { it.mac == mac }

    fun waits(mac: String) = oldest(mac) != null

    fun has(id: String) = items.value.any { it.id == id }

    @Synchronized fun change(id: String, to: (Queued) -> Queued) {
        items.value = items.value.map { if (it.id == id) to(it) else it }
        save()
    }

    // Null when it is gone, as it was sent.
    @Synchronized fun take(id: String): Queued? = items.value.firstOrNull { it.id == id }?.also { cancel(id) }

    @Synchronized fun add(q: Queued): Boolean {
        if (items.value.count { it.mac == q.mac } >= MAX_OUTBOX) return false
        items.value = items.value + q
        save()
        return true
    }

    // Puts back what was taken out, where it was.
    @Synchronized fun bringBack(list: List<Queued>) {
        items.value = (items.value + list).sortedBy { it.at }
        save()
    }

    @Synchronized fun cancel(id: String) {
        items.value = items.value.filter { it.id != id }
        save()
    }

    // Sends those of the Mac in use, the oldest first, until another Mac is picked. One the server refused is dropped
    // with a notice, so it does not block the rest; at the first that failed for another reason (no connection) it
    // stops and that one stays queued. Returns the notices.
    suspend fun flush(inUse: () -> String, send: suspend (Queued) -> SendFailure?): List<String> = lock.withLock {
        val notices = ArrayList<String>()
        val mac = inUse()
        var next = oldest(mac)
        while (next != null) {
            val err = send(next)
            err?.let { notices += it.notice }
            val stays = err?.refused == false
            if (!stays) cancel(next.id)
            next = oldest(mac).takeIf { !stays && inUse() == mac }
        }
        notices
    }
}

// Titles of the saved chats, newest last, so lists and headers do not read the transcript files.
class ChatTitles(private val kv: KeyValue, private val keep: Int = CACHED_CHATS) {
    private val serializer = MapSerializer(String.serializer(), String.serializer())
    private val map = LinkedHashMap<String, String>(
        runCatching { protocolJson.decodeFromString(serializer, kv.get("chatTitles") ?: "{}") }.getOrDefault(emptyMap())
    )

    @Synchronized fun get(id: String) = map[id] ?: ""

    @Synchronized fun set(id: String, title: String) {
        map.remove(id)
        map[id] = title
        while (map.size > keep) map.remove(map.keys.first())
        kv.put("chatTitles", protocolJson.encodeToString(serializer, map))
    }

    @Synchronized fun list(): List<Pair<String, String>> = map.entries.reversed().map { it.key to it.value }
}

@Serializable
data class SavedChat(
    val id: String,
    val title: String = "",
    val earlier: Int = 0,
    val events: List<ChatEvent> = emptyList()
)

// The rows of the last viewed chats as files, so a chat opens without the server.
class TranscriptDisk(
    private val dir: File,
    private val keep: Int = CACHED_CHATS,
    private val maxBytes: Int = MAX_CHAT_BYTES,
    private val write: (File, String) -> Unit = { f, text -> f.writeText(text) }
) {
    private var stamp = 0L

    private fun file(id: String) = File(
        dir,
        id.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(FILE_NAME_MAX).ifEmpty { "chat" } + ".json"
    )

    fun save(id: String, title: String, entry: RecentChats.Entry): Boolean {
        if (entry.events.isEmpty()) return false
        var events = entry.events
        var earlier = entry.earlier
        var json = encode(SavedChat(id, title, earlier, events))
        while (json.length > maxBytes && events.size > 1) {
            val drop = maxOf(1, events.size / TRIM_PARTS)
            events = events.drop(drop)
            earlier += drop
            json = encode(SavedChat(id, title, earlier, events))
        }
        if (json.length > maxBytes) return false
        dir.mkdirs()
        val f = file(id)
        // Write a temp file and rename it over the chat, so a kill partway leaves the last whole copy.
        val tmp = File(dir, f.name + ".tmp")
        write(tmp, json)
        if (!tmp.renameTo(f)) return false
        stamp = maxOf(System.currentTimeMillis(), stamp + 1)
        f.setLastModified(stamp)
        (dir.listFiles() ?: emptyArray()).sortedByDescending { it.lastModified() }.drop(keep).forEach { it.delete() }
        return true
    }

    fun load(id: String): SavedChat? = runCatching {
        protocolJson.decodeFromString(SavedChat.serializer(), file(id).readText()).takeIf { it.id == id }
    }.getOrNull()

    private fun encode(c: SavedChat) = protocolJson.encodeToString(SavedChat.serializer(), c)
}

private const val FILE_NAME_MAX = 80
private const val TRIM_PARTS = 5
