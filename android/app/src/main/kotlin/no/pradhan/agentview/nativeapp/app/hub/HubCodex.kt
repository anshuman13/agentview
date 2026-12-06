package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.SharedItem
import no.pradhan.agentview.nativeapp.app.shareTask
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.voice.voiceAnswer
import no.pradhan.agentview.nativeapp.chat.voice.voicePrompt
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.codex.meetings.encodeResolved
import no.pradhan.agentview.nativeapp.codex.meetings.questionKey
import no.pradhan.agentview.nativeapp.codex.meetings.withResolved
import no.pradhan.agentview.nativeapp.codex.overview.Need
import no.pradhan.agentview.nativeapp.codex.overview.withDismissal
import no.pradhan.agentview.nativeapp.codex.wiki.memoryClaim
import no.pradhan.agentview.nativeapp.codex.wiki.restatedClaim
import no.pradhan.agentview.nativeapp.net.newSessionCmd
import no.pradhan.agentview.nativeapp.net.protocolJson

// A dismissed DM stops waiting and a dismissed bullet is stored on its brief, so every device hides them.
fun Hub.hideNeed(n: Need): Boolean = when (n) {
    is Need.Dm -> codex.update(n.chat, mapOf("waiting" to 0))
    is Need.Slack -> codex.update(
        n.brief,
        mapOf(
            "dismissed" to withDismissal(
                codex.current(n.brief).str("dismissed"),
                n.bullet.key,
                true,
                System.currentTimeMillis()
            )
        )
    )
    else -> false
}

fun Hub.restoreNeed(n: Need) {
    when (n) {
        is Need.Dm -> codex.update(n.chat, mapOf("waiting" to 1))
        is Need.Slack -> codex.update(
            n.brief,
            mapOf(
                "dismissed" to withDismissal(
                    codex.current(n.brief).str("dismissed"),
                    n.bullet.key,
                    false,
                    System.currentTimeMillis()
                )
            )
        )
        else -> {}
    }
}

private const val RESOLVED_KEEP = 500
private const val ASK_TIMEOUT_MS = 120_000L

private fun Hub.holdResolved(keys: List<String>) {
    resolvedQuestions.value = keys
    prefs.edit().putString("questionsResolved", encodeResolved(keys)).apply()
}

fun Hub.resolveQuestion(q: Question, meetings: List<Row>, now: Long) {
    holdResolved(withResolved(resolvedQuestions.value, q, meetings, now))
    if (!readOnly) {
        viewModelScope.launch {
            runCatching {
                api.resolveQuestion(
                    questionKey(q)
                )
            }.onFailure { notify("Could not save. It may show again on other devices.") }
        }
    }
}

// The Mac holds the resolved question keys so every device hides the same questions; prefs are the offline copy.
// A load posts the keys held here that the Mac lacks, then holds both lists.
internal suspend fun Hub.syncResolved() {
    val server = runCatching { api.resolvedQuestions() }.getOrNull() ?: return
    val posted = resolvedQuestions.value.filter { it !in server }
    if (!readOnly) posted.forEach { runCatching { api.resolveQuestion(it) } }
    holdResolved((posted + server + resolvedQuestions.value).distinct().take(RESOLVED_KEEP))
}

// The profile a new task or question goes to when the filter shows both.
var Hub.codexProfile: String
    get() = prefs.getString("codexProfile", WORK) ?: WORK
    set(v) { prefs.edit().putString("codexProfile", v).apply() }

// Sends the question to a new Ask chat for the profile, in the profile's own Ask folder. False when nothing was sent.
fun Hub.askCodex(question: String, profile: String): Boolean {
    if (readOnly) {
        notify("Read-only check, nothing was sent")
        return false
    }
    if (asking) return false
    asking = true
    notify("Opening a new Ask chat")
    viewModelScope.launch {
        try {
            val id = sendCodex(question, profile)?.first
            if (id == null) {
                notify("The Ask chat did not open, the question was not sent")
            } else {
                link.value = DeepLink(chat = id)
            }
        } finally {
            asking = false
        }
    }
    return true
}

// The finished answer to a question put to a new Ask chat, or a failure that says why there is none.
suspend fun Hub.askAnswer(question: String, profile: String): Result<String> {
    if (readOnly) {
        notify("Read-only check, nothing was sent")
        return Result.failure(
            Exception("Read-only check, nothing was sent")
        )
    }
    if (asking) return Result.failure(Exception("A Codex question is already running"))
    asking = true
    try {
        val (id, before) = sendCodex(voicePrompt(question, store.state.value.live), profile)
            ?: return Result.failure(Exception("The Ask chat did not open"))
        return withTimeoutOrNull(ASK_TIMEOUT_MS) {
            store.state.mapNotNull { s ->
                if (s.shownId != id) {
                    return@mapNotNull Result.failure<String>(Exception("The answer is in the Ask chat"))
                }
                val chat = s.live.firstOrNull { it.id == id }
                val busy = chat != null && (chat.running || chat.pending > 0)
                voiceAnswer(s.events, question, before, busy = busy)?.let {
                    Result.success(it)
                }
            }.first()
        } ?: Result.failure(Exception("No answer yet, it may be in the Ask chat"))
    } finally {
        asking = false
    }
}

internal suspend fun Hub.sendCodex(question: String, profile: String): Pair<String, Int>? {
    val id = switchTo(newSessionCmd(profile, provider = "claude")) ?: return null
    submit(question, false) { notify("The question was not sent") }
    return id to 0
}

// Adds shared text as an open Codex task; true once it is saved.
fun Hub.shareToTask(item: SharedItem, profile: String): Boolean {
    val t = shareTask(item.subject, item.text)
    val extra = buildMap<String, Any?> {
        if (t.url != null) put("source_url", t.url)
        put("source", "share")
    }
    val text = if (t.body.isNotEmpty()) "${t.title}\n${t.body}" else t.title
    return codex.capture(text, "open", profile, null, extra) != null
}

class RememberedClaim(val replaced: Boolean, val undo: () -> Unit)

// Adds a live Memory claim, superseding the Memory claim it restates (web wiki.ts saveMemoryClaim).
private fun Hub.saveMemoryClaim(fact: Row?): RememberedClaim? {
    if (fact == null) return null
    val old = restatedClaim(fact.str("text") ?: "", codex.state.value.facts, fact.profile)
    if (!codex.add(fact)) return null
    if (old != null) {
        codex.update(fact, mapOf("replaces" to old.id))
        codex.update(old, mapOf("superseded_by" to fact.id))
    }
    return RememberedClaim(old != null) {
        codex.update(fact, mapOf("deleted" to true))
        if (old != null) codex.update(old, mapOf("superseded_by" to null))
    }
}

// The Memory page's Remember: a live Memory claim in the profile with no source.
fun Hub.rememberInMemory(text: String, profile: String) = savedToMemory(
    saveMemoryClaim(memoryClaim(text, profile, System.currentTimeMillis()))
)

private fun Hub.savedToMemory(claim: RememberedClaim?) {
    if (claim == null) return
    undoable.tryEmit(
        Undoable(if (claim.replaced) "Saved to Memory, replacing a similar claim" else "Saved to Memory", claim.undo)
    )
}

// web Parsed (codex/data/store.ts): the hub's /parse reply.
@Serializable class ParsedTask(val title: String, val details: String? = null, val at: Long? = null)

// Haiku turns a quick or dictated task into a clear title, notes and the time the text names.
suspend fun Hub.parseTask(text: String, profile: String): ParsedTask =
    protocolJson.decodeFromString(
        api.parseTask(
            buildJsonObject {
                put("profile", profile)
                put("text", text)
            }.toString()
        )
    )
