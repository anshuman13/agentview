package no.pradhan.agentview.nativeapp.codex.jobs

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.codex.AssistantRemote
import no.pradhan.agentview.nativeapp.codex.NOON
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.atHour
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dayStart
import no.pradhan.agentview.nativeapp.codex.ymd
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import java.time.LocalDate

// "Reply for me in Slack": the part of the hub's GET /autopilot the phone shows (docs/autopilot.md).
@Serializable
data class SlackAway(val from: String = "", val to: String = "")

@Serializable
data class SlackConfig(
    val enabled: Boolean = false,
    @SerialName("auto_send") val autoSend: Boolean = false,
    @SerialName("dry_run") val dryRun: Boolean = false,
    val away: SlackAway = SlackAway(),
    val dms: Boolean = true
)

@Serializable
data class SlackCheck(val ok: Long? = null, val failed: Long? = null)

@Serializable
data class SlackAsk(
    val id: String = "",
    val who: String? = null,
    val chat: String? = null,
    val status: String = "",
    val text: String? = null,
    val url: String? = null,
    val at: Long = 0
)

@Serializable
data class SlackState(
    val config: SlackConfig = SlackConfig(),
    val mode: String = "off",
    val covered: List<String> = emptyList(),
    val scan: SlackCheck? = null,
    val replies: List<SlackAsk> = emptyList()
)

fun parseSlack(body: String): SlackState = protocolJson.decodeFromString(SlackState.serializer(), body)

fun slackWhen(t: Long, now: Long): String = if (t >= dayStart(now)) clock(t) else dayLabel(t)

private fun awayDay(d: String) = runCatching { dayLabel(atHour(LocalDate.parse(d), NOON)) }.getOrDefault(d)

private fun modeText(s: SlackState, now: Long): String {
    val away = s.config.away
    val ahead = s.config.autoSend && away.to.isNotEmpty() && away.from > ymd(now)
    return when {
        s.mode == "away" -> "Away until ${awayDay(away.to)}"
        ahead -> "Drafts only until ${awayDay(away.from)}"
        else -> "Drafts only"
    }
}

private fun checkText(c: SlackCheck?, now: Long): String {
    val ok = c?.ok ?: 0L
    val failed = c?.failed ?: 0L
    return when {
        failed > 0 && failed >= ok -> "Check failed ${slackWhen(failed, now)}"
        ok > 0 -> "Checked ${slackWhen(ok, now)}"
        else -> "Not checked yet"
    }
}

fun slackLine(s: SlackState, now: Long): String =
    if (s.config.enabled) "${modeText(s, now)} · ${checkText(s.scan, now)}" else "Off"

fun slackCovers(s: SlackState): String =
    (listOfNotNull("DMs".takeIf { s.config.dms }) + s.covered.map { "#$it" }).joinToString(", ").ifEmpty { "Nothing" }

fun autoSendText(s: SlackState): String = when {
    !s.config.autoSend -> "Off: every draft waits for you"
    s.config.dryRun -> "On, as a dry run: nothing is sent"
    else -> "On: answers by itself while you are away"
}

// A held ask that was handled on its task shows how it ended.
fun askBadge(r: SlackAsk, items: List<Row>): Pair<String, BadgeTone> {
    val item = if (r.status == "held") items.firstOrNull { it.id == r.id && it.source == "slack" } else null
    if (item != null && item.status != "suggested" && item.status != "open") {
        return if (item.status == "dismissed") "Skipped" to BadgeTone.Quiet else "Done" to BadgeTone.Done
    }
    return when (r.status) {
        "held" -> "Held" to BadgeTone.Waiting
        "sent" -> "Sent" to BadgeTone.Done
        "error" -> "Failed" to BadgeTone.Failed
        "dry", "skipped" -> "Skipped" to BadgeTone.Quiet
        else -> r.status to BadgeTone.Quiet
    }
}

fun askTask(r: SlackAsk, items: List<Row>): Row? = items.firstOrNull {
    !it.deleted && ((r.id.isNotEmpty() && it.id == r.id) || (r.url != null && it.sourceUrl == r.url))
}

// Reads the hub's settings and saves one key at a time; the hub keeps every key that is not sent. Nothing is saved
// before a tap, and a load that ran beside a save is dropped, since it may hold the value from before it.
class SlackReplies(private val remote: AssistantRemote, private val writes: Writes) {
    var state by mutableStateOf<SlackState?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var saving by mutableStateOf(false)
        private set
    private var saves = 0

    suspend fun load() {
        val at = saves
        val got = attempt { parseSlack(remote.autopilot(null)) }
        if (at != saves || saving) return
        got.onSuccess { show(it) }.onFailure { error = loadErrorText(it.message ?: "Could not load") }
    }

    fun setEnabled(on: Boolean) = save("enabled", on)
    fun setAutoSend(on: Boolean) = save("auto_send", on)

    private fun save(key: String, on: Boolean) {
        if (saving) return
        saving = true
        var saved: SlackState? = null
        val patch = buildJsonObject { put(key, on) }.toString()
        writes.run("Could not save", { saved = parseSlack(remote.autopilot(patch)) }) {
            saves++
            saving = false
            saved?.let(::show)
        }
    }

    private fun show(s: SlackState) {
        state = s
        error = null
    }
}
