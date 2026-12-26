package no.pradhan.agentview.nativeapp.codex.jobs

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.ActionResult
import no.pradhan.agentview.nativeapp.app.KeptAnswers
import no.pradhan.agentview.nativeapp.app.NoticeOp
import no.pradhan.agentview.nativeapp.app.keptOf
import no.pradhan.agentview.nativeapp.app.notSent
import no.pradhan.agentview.nativeapp.codex.AssistantRemote
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.attempt

private const val LAST_KEY = "slackReplies:"
private const val HTTP_DOWN = 500

internal fun slackPatch(key: String, on: Boolean) = buildJsonObject { put(key, on) }.toString()

// The stop of the Slack replies on one Mac, and what that Mac said last, so it can be stopped while it is away.
interface SlackStops {
    // The switches whose stop waits.
    fun waits(): Set<String>
    suspend fun stop(key: String): ActionResult

    // False when it no longer waited.
    fun takeBack(key: String): Boolean
    fun last(): String?
    fun remember(body: String)
}

// Mordin itself can be off while its Mac answers, which says so with a 502.
suspend fun stopReplies(remote: AssistantRemote, readOnly: Boolean, key: String): ActionResult = when {
    readOnly -> ActionResult.ReadOnly
    else -> attempt { remote.autopilot(slackPatch(key, false)) }.fold({ ActionResult.Sent }, ::stopFailure)
}

private fun stopFailure(e: Throwable): ActionResult {
    val failed = notSent(e as? Exception ?: throw e)
    return if (e is ApiError && e.code >= HTTP_DOWN) failed.copy(away = true) else failed
}

class KeptSlackStops(context: Context, private val prefs: SharedPreferences, private val origin: String) : SlackStops {
    val kept: KeptAnswers = keptOf(context)

    override fun waits() =
        kept.all().filter { it.op == NoticeOp.STOP_REPLIES && it.notice.origin == origin }.map { it.text }.toSet()

    override suspend fun stop(key: String) = withContext(Dispatchers.IO) { kept.stopReplies(origin, key) }
    override fun takeBack(key: String) = kept.takeBackStop(origin, key)
    override fun last(): String? = prefs.getString(LAST_KEY + origin, null)
    override fun remember(body: String) = prefs.edit().putString(LAST_KEY + origin, body).apply()
}
