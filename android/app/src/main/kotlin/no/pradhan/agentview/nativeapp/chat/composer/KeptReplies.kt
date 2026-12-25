package no.pradhan.agentview.nativeapp.chat.composer

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.MAX_DRAFTS
import no.pradhan.agentview.nativeapp.net.NOT_CONNECTED
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson

// What was answered of a request with questions, and the question that shows. For a plan the comment on each paragraph.
@Serializable
internal data class Half(val step: Int = 0, val replies: List<Reply> = emptyList())

// The answers that have not arrived yet, kept across restarts; the oldest go first (desktop store/drafts.rs).
internal class KeptReplies(private val kv: KeyValue) {
    private val serializer = MapSerializer(String.serializer(), Half.serializer())
    private val map = LinkedHashMap(kv.decodeOrKeep("answers", serializer, emptyMap()))

    fun get(p: Pending, count: Int) = map[key(p)]
        ?.takeIf { it.replies.size == count && it.step in it.replies.indices }
        ?: Half(0, List(count) { Reply() })

    fun set(q: Pending, half: Half) {
        map.remove(key(q))
        if (half.replies.any { it != Reply() }) map[key(q)] = half
        while (map.size > MAX_DRAFTS) map.remove(map.keys.first())
        save()
    }

    fun forget(q: Pending) {
        if (map.remove(key(q)) != null) save()
    }

    private fun save() = kv.put("answers", protocolJson.encodeToString(serializer, map))

    private fun key(p: Pending): String {
        val asks = (p as? Pending.Question)?.questions.orEmpty().map { it.question }
        return (listOf(p.id) + asks).joinToString("\n")
    }
}

// Why an answer did not arrive (desktop pending.rs not_sent).
internal fun notSent(why: String): String {
    val reason = if (why == NOT_CONNECTED) "There is no connection" else why.trimEnd('.')
    return "Your answer is kept, but not sent. $reason."
}
