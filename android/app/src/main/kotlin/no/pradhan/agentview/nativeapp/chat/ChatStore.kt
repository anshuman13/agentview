package no.pradhan.agentview.nativeapp.chat

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatPart
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.appendTo
import no.pradhan.agentview.nativeapp.workspace.Findings

const val ROW_WINDOW = 150
const val CACHED_CHATS = 8
private const val HOLD_WINDOWS = 4

// The last rows of the most recently viewed chats.
class RecentChats(private val size: Int = CACHED_CHATS) {
    data class Entry(val events: List<ChatEvent>, val earlier: Int)

    private val map = LinkedHashMap<String, Entry>()
    val ids: List<String> @Synchronized get() = map.keys.toList()

    @Synchronized fun put(id: String, events: List<ChatEvent>, earlier: Int) {
        if (events.isEmpty()) return
        val kept = events.takeLast(ROW_WINDOW)
        map.remove(id)
        map[id] = Entry(kept, earlier + events.size - kept.size)
        while (map.size > size) map.remove(map.keys.first())
    }

    @Synchronized fun get(id: String) = map[id]

    @Synchronized fun retainOnly(live: Set<String>) { map.keys.retainAll(live) }

    @Synchronized fun clear() = map.clear()
}

data class StoreState(
    val live: List<LiveChat> = emptyList(),
    val runs: List<ChatRun> = emptyList(),
    val shownId: String = "",
    val events: List<ChatEvent> = emptyList(),
    val earlier: Int = 0,
    val settled: Boolean = false,
    val session: SessionInfo? = null,
    // The requests in the order they came. Those that ask now, and when the first of the ones you put off asks again.
    val asks: List<Pending> = emptyList(),
    val pending: List<Pending> = emptyList(),
    val later: Long? = null,
    // The chat where you chose Answer now: what you put off there asks here, until you look at another chat.
    val answering: String? = null,
    // Prompts the server's event is not here for. Those of the shown chat are also the last of `events`.
    val outgoing: List<Outgoing> = emptyList(),
    // The older part of the chat you went to, which shows instead of `events` until it reaches them.
    val part: ChatPart? = null,
) {
    // What the transcript shows, and how many events come before that.
    val shown get() = part?.events ?: events
    val before get() = part?.earlier ?: earlier
}

// An older part of the chat that reached the newest events, as one list with them. Null while something is between
// them. The Mac's `joined` runs the same cases (`shared/fixtures/chat-part.json`).
fun joined(part: ChatPart, live: List<ChatEvent>): Pair<List<ChatEvent>, Int>? {
    val place = part.events.withIndex().associate { (i, e) -> e.id to i }
    val meets = live.indexOfFirst { it.id in place }
    if (meets < 0 && part.later > 0) return null
    val events = if (meets >= 0) {
        part.events.take(place.getValue(live[meets].id)) + live.drop(meets)
    } else {
        // An event can have another id once it is saved.
        val last = part.events.lastOrNull()?.at ?: Long.MIN_VALUE
        part.events + live.dropWhile { it.at <= last }
    }
    return events to part.earlier
}

private fun StoreState.showing(part: ChatPart): StoreState = joined(part, events)
    ?.let { (events, earlier) -> copy(events = events, earlier = earlier, part = null) }
    ?: copy(part = part)

private fun StoreState.asking(asks: List<Pending>, answering: String? = this.answering): StoreState {
    val (open, off) = asks.partition { it.until == null || answering == shownId }
    return copy(asks = asks, pending = open, later = off.mapNotNull { it.until }.minOrNull(), answering = answering)
}

// Holds the live list and the events of the viewed chat; the server streams events for one chat at a time.
class ChatStore(
    private val persist: (String, RecentChats.Entry) -> Unit = { _, _ -> },
    private val restore: (String) -> RecentChats.Entry? = { null },
    private val now: () -> Long = System::currentTimeMillis,
) {
    val state = MutableStateFlow(StoreState())
    val cache = RecentChats()

    // The chat the user asked for; an init for any other chat is a leftover of an earlier view.
    @Volatile var wanted = ""
        private set

    @Volatile private var switching = false

    // Whether the transcript sits at its latest row with find closed, so new events may drop the oldest held ones.
    @Volatile var atLatest = false

    fun expectSwitch() { switching = true }
    fun cancelSwitch() { switching = false }

    fun handle(m: ServerMessage) {
        when (m) {
            is ServerMessage.Init -> {
                if (switching && m.chatId != wanted) {
                    wanted = m.chatId
                    switching = false
                } else if (wanted.isNotEmpty() && m.chatId != wanted) return
                state.update {
                    val page = if (it.settled && it.shownId == m.chatId) {
                        mergeTail(
                            lifted(it.events),
                            it.earlier,
                            m.events,
                            m.earlier
                        )
                    } else {
                        m.events to m.earlier
                    }
                    // A chat that went back to an earlier point has fewer events, and shows its newest.
                    val same = it.settled && it.shownId == m.chatId
                    val shrank = m.earlier + m.events.size < it.earlier + lifted(it.events).size
                    it.copy(
                        part = it.part.takeIf { same && !shrank },
                        shownId = m.chatId,
                        events = page.first,
                        earlier = page.second,
                        settled = true,
                        session = m.session
                    ).asking(m.pending, it.answering?.takeIf { a -> a == m.chatId })
                        .drawn(heard(it.outgoing, m, it.shownId, now()))
                }
            }
            is ServerMessage.Event -> state.update { s ->
                if (!s.settled) return@update s
                val shown = inPart(s, m.event)
                if (s.outgoing.isEmpty()) return@update withEvent(shown, m.event)
                withEvent(shown.copy(events = lifted(s.events)), m.event).drawn(heard(s.outgoing, m, s.shownId, now()))
            }
            is ServerMessage.Append -> state.update { s ->
                if (!s.settled) return@update s
                val i = s.events.indexOfLast { it.id == m.id }
                val ev = if (i < 0) null else appendTo(s.events[i], m.offset, m.text)
                if (ev == null) s else s.copy(events = s.events.toMutableList().also { it[i] = ev })
            }
            is ServerMessage.Live -> {
                cache.retainOnly(m.chats.map { it.id }.toSet())
                state.update { it.copy(live = m.chats) }
            }
            is ServerMessage.Runs -> state.update { it.copy(runs = m.runs) }
            is ServerMessage.SessionUpdate -> state.update { s ->
                if (s.settled && m.session.id == s.shownId) {
                    s.copy(
                        session = merged(s.session, m)
                    )
                } else {
                    s
                }
            }
            is ServerMessage.PendingAdded -> state.update { s ->
                val held = s.asks.indexOfFirst { it.id == m.request.id }
                when {
                    !s.settled -> s
                    held < 0 -> s.asking(s.asks + m.request)
                    // One that asks again keeps its place.
                    else -> s.asking(s.asks.toMutableList().also { it[held] = m.request })
                }
            }
            is ServerMessage.Resolved -> state.update { s ->
                if (s.asks.any { it.id == m.id }) s.asking(s.asks.filter { it.id != m.id }) else s
            }
            is ServerMessage.Error, is ServerMessage.Findings, is ServerMessage.FileChanged,
            is ServerMessage.PhoneAlarm, is ServerMessage.LookAtPage, is ServerMessage.Restarting,
            is ServerMessage.RestartCancelled, is ServerMessage.AppUpdate, is ServerMessage.Seen, is ServerMessage.Pins,
            is ServerMessage.Sketch, is ServerMessage.Other -> {
            }
        }
    }

    private fun inPart(s: StoreState, e: ChatEvent): StoreState {
        val part = s.part?.takeIf { p -> p.events.any { it.id == e.id } } ?: return s
        return s.copy(part = part.copy(events = part.events.map { if (it.id == e.id) e else it }))
    }

    private fun withEvent(s: StoreState, e: ChatEvent): StoreState {
        val i = s.events.indexOfLast { it.id == e.id }
        return when {
            i >= 0 -> s.copy(events = s.events.toMutableList().also { it[i] = e })
            s.earlier > 0 && s.events.isNotEmpty() && e.at < s.events.first().at -> s
            !atLatest -> s.copy(events = s.events + e)
            else -> {
                val (events, earlier) =
                    trimHeld(s.events + e, s.earlier, HOLD_WINDOWS * ROW_WINDOW, 2 * ROW_WINDOW)
                s.copy(events = events, earlier = earlier)
            }
        }
    }

    fun show(id: String) {
        wanted = id
        val was = state.getAndUpdate { s ->
            if (id == s.shownId) {
                s
            } else {
                cache.get(
                    id
                ).let { hit ->
                    s.copy(
                        shownId = id,
                        events = hit?.events ?: emptyList(),
                        earlier = hit?.earlier ?: 0,
                        settled = false,
                        session = null,
                        part = null
                    ).asking(emptyList(), s.answering?.takeIf { it == id }).drawn(s.outgoing)
                }
            }
        }
        if (was.shownId != id) remember(was)
    }

    suspend fun fill(id: String) {
        if (cache.get(id) != null) return
        val hit = withContext(Dispatchers.IO) { restore(id) } ?: return
        state.update { s ->
            if (s.shownId == id && !s.settled && lifted(s.events).isEmpty()) {
                s.copy(
                    events = hit.events,
                    earlier = hit.earlier
                ).drawn(s.outgoing)
            } else {
                s
            }
        }
    }

    fun prepend(chat: String, first: String, older: List<ChatEvent>, earlier: Int) {
        state.update { s ->
            if (s.shownId != chat || s.shown.firstOrNull()?.id != first) return@update s
            s.part?.let { return@update s.copy(part = it.copy(events = older + it.events, earlier = earlier)) }
            val have = s.events.mapTo(HashSet()) { it.id }
            s.copy(events = older.filter { it.id !in have } + s.events, earlier = earlier)
        }
    }

    // Shows the held events with this one. False when it is not loaded.
    fun turnTo(chat: String, id: String): Boolean {
        val s = state.updateAndGet { s ->
            val held = s.shown.any { it.id == id } || s.events.none { it.id == id }
            if (s.shownId != chat || held) s else s.copy(part = null)
        }
        return s.shownId == chat && s.shown.any { it.id == id }
    }

    fun showPart(chat: String, part: ChatPart) = state.update { if (it.shownId == chat) it.showing(part) else it }

    // The page after the part's last event.
    fun append(chat: String, last: String, next: ChatPart) = state.update { s ->
        val part = s.part?.takeIf { s.shownId == chat && it.events.lastOrNull()?.id == last } ?: return@update s
        s.showing(part.copy(events = part.events + next.events, later = next.later))
    }

    // Back to the newest messages.
    fun leavePart() = state.update { if (it.part == null) it else it.copy(part = null) }

    // Draws a prompt that leaves for the server. One sent again that the server had shows already. `to` is empty for
    // the chat the server opened by itself, the one shown.
    fun send(to: String, e: ChatEvent) {
        state.update { s ->
            val chat = to.ifEmpty { s.shownId }
            if (s.shownId == chat && s.events.any { it.id == e.id }) return@update s
            // What you say comes at the end, so the chat goes back there.
            val end = if (s.shownId == chat) s.copy(part = null) else s
            end.drawn(s.outgoing + Outgoing(chat, e.copy(sending = true)))
        }
    }

    // The server answered that it has the prompt.
    fun sent(id: String) {
        state.update { s ->
            s.copy(outgoing = s.outgoing.map { if (it.event.id == id) it.copy(takenAt = now()) else it })
        }
    }

    // The prompt did not reach the server.
    fun unsend(id: String) {
        state.update { s -> s.drawn(s.outgoing.filter { it.event.id != id }) }
    }

    // What you put off in `chat` asks here, also when the chat opens after this. Null makes it quiet again.
    fun answerNow(chat: String?) = state.update { s ->
        if (s.answering == chat) s else s.asking(s.asks, chat)
    }

    fun close() = remember(state.value)

    private fun remember(s: StoreState) {
        if (s.shownId.isEmpty() || !s.settled) return
        cache.put(s.shownId, lifted(s.events), s.earlier)
        cache.get(s.shownId)?.let { persist(s.shownId, it) }
    }

    fun reset() {
        wanted = ""
        switching = false
        cache.clear()
        state.value = StoreState()
    }
}

fun trimHeld(events: List<ChatEvent>, earlier: Int, max: Int, keep: Int): Pair<List<ChatEvent>, Int> =
    if (events.size <= max || keep >= events.size) {
        events to earlier
    } else {
        events.takeLast(keep) to earlier + events.size - keep
    }

fun merged(held: SessionInfo?, m: ServerMessage.SessionUpdate): SessionInfo =
    if (held == null) {
        m.session
    } else {
        m.session.copy(
            commands = if ("commands" in m.keeps) held.commands else m.session.commands,
            mcp = if ("mcp" in m.keeps) held.mcp else m.session.mcp,
            told = if ("told" in m.keeps) held.told else m.session.told,
        )
    }

fun mergeTail(
    held: List<ChatEvent>,
    heldEarlier: Int,
    tail: List<ChatEvent>,
    earlier: Int
): Pair<List<ChatEvent>, Int> {
    val at = if (tail.isEmpty()) -1 else held.indexOfFirst { it.id == tail[0].id }
    val kept = if (at >= 0 && heldEarlier + at == earlier) held.subList(0, at) else emptyList()
    return (kept + tail) to maxOf(0, earlier - kept.size)
}
