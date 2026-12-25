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

// What was answered of a request with questions, and the question that shows.
@Serializable
internal data class Half(val step: Int = 0, val replies: List<Reply> = emptyList())

// The answers that have not arrived yet, kept across restarts; the oldest go first (desktop store/drafts.rs).
internal class KeptReplies(private val kv: KeyValue) {
    private val serializer = MapSerializer(String.serializer(), Half.serializer())
    private val map = LinkedHashMap(kv.decodeOrKeep("answers", serializer, emptyMap()))

    fun get(q: Pending.Question) = map[key(q)]
        ?.takeIf { it.replies.size == q.questions.size && it.step in q.questions.indices }
        ?: Half(0, q.questions.map { Reply() })

    fun set(q: Pending.Question, half: Half) {
        map.remove(key(q))
        if (half.replies.any { it != Reply() }) map[key(q)] = half
        while (map.size > MAX_DRAFTS) map.remove(map.keys.first())
        save()
    }

    fun forget(q: Pending.Question) {
        if (map.remove(key(q)) != null) save()
    }

    private fun save() = kv.put("answers", protocolJson.encodeToString(serializer, map))

    private fun key(q: Pending.Question) = (listOf(q.id) + q.questions.map { it.question }).joinToString("\n")
}

// Why an answer did not arrive (desktop pending.rs not_sent).
internal fun notSent(why: String): String {
    val reason = if (why == NOT_CONNECTED) "There is no connection" else why.trimEnd('.')
    return "Your answer is kept, but not sent. $reason."
}
