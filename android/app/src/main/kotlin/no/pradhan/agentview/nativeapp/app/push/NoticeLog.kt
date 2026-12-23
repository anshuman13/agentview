package no.pradhan.agentview.nativeapp.app.push

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.protocolJson
import kotlin.math.abs

private const val LOG_KEY = "told"
private const val KEPT = 50
private const val NEAR_MS = 60_000L

enum class Way { Stream, Push }

@Serializable
private data class Told(
    val way: Way,
    val kind: NoticeKind,
    val chat: String,
    val request: String,
    val run: String,
    val at: Long
) {
    // A request is the same by its id. The stream has none when it could not read the request.
    fun same(o: Told): Boolean {
        val near = abs(at - o.at) <= NEAR_MS
        return when {
            run.isNotEmpty() || o.run.isNotEmpty() ->
                run == o.run && near && (kind == NoticeKind.Approval) == (o.kind == NoticeKind.Approval)
            request.isNotEmpty() && o.request.isNotEmpty() -> request == o.request
            else -> chat == o.chat && kind == o.kind && near
        }
    }
}

// The last notices about chats and runs and the way they came, so one that comes both ways shows once.
class NoticeLog(private val store: KeyValue) {
    private val list = ListSerializer(Told.serializer())

    // False when the other way brought it already. Each match counts once.
    @Synchronized fun first(way: Way, n: Notice, now: Long = System.currentTimeMillis()): Boolean {
        if (n.chatId.isEmpty() || oneWay(way, n)) return true
        val told = Told(way, n.kind, n.chatId, n.requestId, n.runId, if (n.at > 0) n.at else now)
        val was = store.get(LOG_KEY)
            ?.let { runCatching { protocolJson.decodeFromString(list, it) }.getOrNull() }.orEmpty()
        val twin = was.firstOrNull { it.way != way && it.same(told) }
        val next = if (twin == null) (was + told).takeLast(KEPT) else was - twin
        store.put(LOG_KEY, protocolJson.encodeToString(list, next))
        return twin == null
    }

    // A quiet chat is only pushed.
    private fun oneWay(way: Way, n: Notice) =
        n.kind == NoticeKind.Approval && n.requestId.isEmpty() && n.runId.isEmpty() && way == Way.Push
}
