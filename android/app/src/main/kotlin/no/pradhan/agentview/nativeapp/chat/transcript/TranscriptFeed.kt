package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.agents.buildAgents
import no.pradhan.agentview.nativeapp.net.ChatEvent
import kotlin.coroutines.CoroutineContext

const val TOKEN_BATCH_MS = 32L

// A chat's transcript and everything the chat screens derive from it, built once per change.
@Immutable
class ChatView(
    val chat: String,
    val events: List<ChatEvent>,
    val items: List<Item>,
    val agents: List<Agent>,
    val cost: Double,
    val changed: List<String>, // one path per edit, so a later edit of a reverted file shows again
    val rewinds: Map<String, Item.User>, // rewindReplies(items)
    val days: Map<String, String>,
    val dayOf: Map<String, String>,
    val ats: Map<String, Long>,
    val docCards: Set<String>,
    val folds: List<FoldRow>,
    val answers: Set<String>, // turnAnswers(items, running = false)
    val openAnswer: String?, // the reply a running chat's turnAnswers leaves out
    val replyCount: Int,
    val part: Boolean = false, // an older part of the chat, with more after it
) {
    // Newest first, the order the reversed list draws.
    val rows: List<Item> = items.asReversed()
    val foldRows: List<FoldRow> = folds.asReversed()

    // The reply that shows its buttons: the newest one, until a newer prompt.
    val lastReply: String? = items.lastOrNull { it is Item.User || it is Item.Assistant }?.id

    // What stands under the last reply once nothing runs.
    val finished: List<String> by lazy {
        val last = items.lastOrNull { it !is Item.Step || !isNoise(it.use.name) }
        if (last is Item.Assistant && !last.streaming) finishedOf(events) else emptyList()
    }

    fun withItem(
        events: List<ChatEvent>,
        items: List<Item>,
        item: Item,
        answers: Set<String> = this.answers,
        openAnswer: String? = this.openAnswer
    ) =
        ChatView(
            chat, events, items, agents, cost, changed, rewinds, days, dayOf, ats, docCards,
            folds.map {
                it.with(
                    item
                )
            },
            answers, openAnswer, replyCount, part
        )

    companion object {
        val EMPTY = buildView("", emptyList(), 0L, null)
    }
}

fun buildView(
    chat: String,
    events: List<ChatEvent>,
    now: Long,
    prev: ChatView?,
    part: Boolean = false
): ChatView {
    val built = buildTranscript(events)
    val before = if (prev?.chat == chat) prev.items.associateBy { it.id } else emptyMap()
    val items = built.map { b -> before[b.id]?.takeIf { it == b } ?: b }
    val days = dayDividers(items, now)
    val answers = turnAnswers(items)
    return ChatView(
        chat, events, items, buildAgents(events, items), chatCost(events),
        items.filterIsInstance<Item.File>().filter { it.error == null }.map { it.path },
        rewindReplies(items), days, dayOfRows(items, days),
        events.associate { it.id to it.at }, docCardIds(items),
        if (prev?.chat == chat) {
            foldTurns(
                items,
                events,
                prev.items,
                prev.events,
                prev.folds
            )
        } else {
            foldTurns(
                items,
                events
            )
        },
        answers, openAnswerOf(items, answers), items.count { it is Item.Assistant }, part,
    )
}

private fun openAnswerOf(items: List<Item>, answers: Set<String>) =
    (answers - turnAnswers(items, running = true)).firstOrNull()

private fun FoldRow.with(item: Item): FoldRow = when (this) {
    is FoldRow.Row -> if (it.id == item.id) FoldRow.Row(item) else this
    is FoldRow.Fold -> if (hidden.any { it.id == item.id }) {
        copy(
            hidden = hidden.map { if (it.id == item.id) item else it }
        )
    } else {
        this
    }
}

private fun patched(prev: ChatView, events: List<ChatEvent>): ChatView? {
    if (events.size != prev.events.size) return null
    var at = -1
    for (i in events.indices) if (events[i] !== prev.events[i]) {
        if (at >= 0) return null
        at = i
    }
    if (at < 0) return prev
    val old = prev.events[at]
    val new = events[at]
    val sameRow = new.parent == null && new.id == old.id && new.at == old.at
    if (old.kind != "assistant" || new.kind != "assistant" || !sameRow) return null
    val text = stripRound(new.text)
    val row = prev.items.indexOfFirst { it.id == new.id }
    if (text.isBlank() || row < 0 || prev.items[row] !is Item.Assistant) return null
    val item = Item.Assistant(new.id, text, new.streaming)
    val items = prev.items.toMutableList().also { it[row] = item }
    if ((prev.items[row] as Item.Assistant).streaming == item.streaming) return prev.withItem(events, items, item)
    val answers = turnAnswers(items)
    return prev.withItem(events, items, item, answers, openAnswerOf(items, answers))
}

// Messages the agent has not read stay out: they are in the strip above the box (chat/waiting).
fun nextView(
    prev: ChatView,
    chat: String,
    events: List<ChatEvent>,
    now: Long,
    part: Boolean = false
): ChatView {
    val read = if (events.any { it.queued }) events.filter { !it.queued } else events
    val same = prev.chat == chat && prev.part == part
    return (if (same) patched(prev, read) else null) ?: buildView(chat, read, now, prev, part)
}

// The events of a chat. part: they are an older part of it.
class Shown(val chat: String, val events: List<ChatEvent>, val part: Boolean = false)

// Builds the view of the shown chat off the main thread. Updates of a chat that is already showing rows are batched to
// one per TOKEN_BATCH_MS.
class TranscriptFeed(
    source: Flow<Shown>,
    scope: CoroutineScope,
    context: CoroutineContext = Dispatchers.Default,
    private val batchMs: Long = TOKEN_BATCH_MS,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val _view = MutableStateFlow(ChatView.EMPTY)
    val view: StateFlow<ChatView> = _view

    init {
        scope.launch(context) {
            source.conflate().collect { shown ->
                val (chat, events) = shown.chat to shown.events
                val prev = _view.value
                _view.value = nextView(prev, chat, events, now(), shown.part)
                if (chat == prev.chat && events.isNotEmpty() && prev.events.isNotEmpty()) delay(batchMs)
            }
        }
    }
}
