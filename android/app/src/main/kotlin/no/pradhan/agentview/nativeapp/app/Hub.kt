package no.pradhan.agentview.nativeapp.app

import android.app.Application
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.WaitingStore
import no.pradhan.agentview.nativeapp.WaitingWidget
import no.pradhan.agentview.nativeapp.chat.ChatStore
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.RecentChats
import no.pradhan.agentview.nativeapp.chat.TranscriptFeed
import no.pradhan.agentview.nativeapp.chat.draftKey
import no.pradhan.agentview.nativeapp.chat.encodeModels
import no.pradhan.agentview.nativeapp.chat.modelGroup
import no.pradhan.agentview.nativeapp.chat.modelsKey
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.NeedsView
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.meetings.parseResolved
import no.pradhan.agentview.nativeapp.codex.needsView
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.net.ChatTitles
import no.pradhan.agentview.nativeapp.net.Drafts
import no.pradhan.agentview.nativeapp.net.EventStream
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.ModelInfo
import no.pradhan.agentview.nativeapp.net.Outbox
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.net.READ_ONLY_OPEN
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.net.SavedPrompts
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.TranscriptDisk
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.openSessionCmd
import no.pradhan.agentview.nativeapp.net.parseMessage
import no.pradhan.agentview.nativeapp.net.phoneAlarmResultCmd
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.sharedHttp
import no.pradhan.agentview.nativeapp.net.steerCmd
import no.pradhan.agentview.nativeapp.net.viewCmd
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.mutedIds
import no.pradhan.agentview.nativeapp.sessions.rowId
import no.pradhan.agentview.nativeapp.sessions.rowsById
import no.pradhan.agentview.nativeapp.sessions.state
import no.pradhan.agentview.nativeapp.sessions.unlistedBuild
import no.pradhan.agentview.nativeapp.ui.SNACK_MS
import no.pradhan.agentview.nativeapp.ui.codeFontSize
import no.pradhan.agentview.nativeapp.workspace.Findings
import no.pradhan.agentview.nativeapp.workspace.appendPrompt
import java.io.File
import java.time.LocalTime
import java.time.ZonedDateTime
import java.util.UUID

const val DEFAULT_ORIGIN = "http://localhost:7777"
const val WORKSPACE_MIN_AGE_MS = 30_000L
const val BUILD_RETRY_MS = 3_000L
private const val CHAT_KEY = "chat"
private const val FLUSH_RETRY_MS = 15_000L

class Undoable(val text: String, val ms: Long, val undo: (() -> Unit)?) {
    constructor(text: String, undo: (() -> Unit)?) : this(text, SNACK_MS, undo)
}

@OptIn(ExperimentalCoroutinesApi::class)
class Hub(internal val app: Application, private val saved: SavedStateHandle) : AndroidViewModel(app) {
    internal val prefs = app.getSharedPreferences("agentview", 0)

    internal val cid = UUID.randomUUID().toString()

    val client = sharedHttp

    private val disk = TranscriptDisk(File(app.filesDir, "transcripts"))

    val drafts = Drafts(PrefsKeyValue(prefs))

    val savedPrompts = SavedPrompts(PrefsKeyValue(prefs))

    val outbox = Outbox(PrefsKeyValue(prefs))

    val portfolio = no.pradhan.agentview.nativeapp.finance.PortfolioPref(PrefsKeyValue(prefs))
    val companiesView = no.pradhan.agentview.nativeapp.finance.CompaniesPref(PrefsKeyValue(prefs))
    val priceScale = no.pradhan.agentview.nativeapp.finance.ScalePref(PrefsKeyValue(prefs))

    private val titles = ChatTitles(PrefsKeyValue(prefs))

    internal var flushing: Job? = null

    internal var flushFailedAt = 0L

    val store: ChatStore = ChatStore(
        persist = { id, e ->
            val title = store.state.value.live.firstOrNull { it.id == id }?.title
            viewModelScope.launch(Dispatchers.IO) {
                runCatching {
                    val name = title ?: titles.get(id)
                    if (disk.save(id, name, e)) titles.set(id, name)
                }
            }
        },
        restore = { id -> disk.load(id)?.let { RecentChats.Entry(it.events, it.earlier) } },
    ).also { s -> saved.get<String>(CHAT_KEY)?.takeIf { it.isNotEmpty() }?.let { showChat(s, it) } }

    val notifier = Notifier(app)

    val modelLists = mutableMapOf<String, MutableStateFlow<List<ModelInfo>>>()

    val voiceRequest = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    val fileChanged = MutableSharedFlow<String>(extraBufferCapacity = 8)

    val draftChanged = MutableSharedFlow<String>(extraBufferCapacity = 1)

    val composerFocus = MutableSharedFlow<String>(extraBufferCapacity = 1)

    // The integrations the server's settings file turns on (shared/protocol.ts PublicSettings).
    val deploy = MutableStateFlow(false)

    val providers = MutableStateFlow<List<ProviderOption>>(emptyList())

    val defaultProvider = MutableStateFlow("claude")

    val featureUse = MutableStateFlow(false)

    val hiddenFeatures = MutableStateFlow<List<String>>(emptyList())

    val origin = MutableStateFlow(prefs.getString("origin", null) ?: DEFAULT_ORIGIN)

    internal val _connected = MutableStateFlow(false)

    val connected: StateFlow<Boolean> = _connected

    val notice = MutableStateFlow<String?>(null)

    // The one way to show a snackbar notice; with undo it carries an Undo action.
    fun notify(text: String, undo: (() -> Unit)? = null) {
        if (undo == null) notice.value = text else undoable.tryEmit(Undoable(text, undo))
    }

    // A pending server restart (its waitingOn list, null from an older server); cleared when the link drops or it is cancelled.
    val restart = MutableStateFlow<ServerMessage.Restarting?>(null)

    // Elements picked in the Browser screen, shown as chips in the composer and added to the next prompt (web agentview:element).
    val elements = MutableStateFlow<List<no.pradhan.agentview.nativeapp.workspace.PickedElement>>(emptyList())

    val link = MutableStateFlow<DeepLink?>(null)
    val sketchSlug = MutableStateFlow<String?>(null)

    // finance?symbol= and finance?view=watchlist: the Finance page opens that stock page or the watchlist screen.
    val financeLink = MutableStateFlow<DeepLink?>(null)

    // An MCP server or tool picked on the MCP page; the next composer shown adds it as a use chip.
    val termId = MutableStateFlow<String?>(null)

    // Review findings by target, a PR number or "local"; null clears one.
    val findings = MutableStateFlow<Map<String, ReviewFindings>>(emptyMap())

    val workspace = MutableStateFlow(Workspace())

    // The archived chats the server keeps for BIN_MS (/api/sessions/bin), shown at the end of the Sessions list.
    val bin = MutableStateFlow<List<BinnedSession>>(emptyList())

    // The services hidden on the MCP page (/api/mcp/groups); the counts leave them out.
    val mcpGroups = MutableStateFlow<Map<String, String>>(emptyMap())

    // Every badge number (app/CountsLogic.kt), from the chats, the MCP servers and the Codex row totals.
    val counts = MutableStateFlow(AppCounts())

    // The Needs you list of the Codex filter, worked out once off the main thread for the badge and the screens.
    val needed = MutableStateFlow(NeedsView(emptyList(), emptyList()))

    val loadingEarlier = MutableStateFlow(false)

    // The Codex ask bar's draft and uploads live here, so a photo that finishes after the bar left (camera, page switch) still lands in it.
    val codexDraft = saved.getStateFlow("codexDraft", "")

    fun setCodexDraft(text: String) { saved["codexDraft"] = text }

    val codexUploads = MutableStateFlow(0)

    val api = Api({ origin.value }, client)

    val codex =
        CodexStore(
            viewModelScope,
            api::assistantChanges,
            api::assistantSync,
            { !readOnly },
            { notify(it) },
            cache = File(app.filesDir, "codex-rows.json")
        )

    init { viewModelScope.launch { codex.restore() } }

    val notifyOn = MutableStateFlow(prefs.getBoolean("notify", true))
    val quietHours = MutableStateFlow(prefs.getString("quietHours", "") ?: "")

    val shared = MutableStateFlow<SharedItem?>(null)

    val undoable = MutableSharedFlow<Undoable>(extraBufferCapacity = 1)

    val showTurn = MutableStateFlow<String?>(null)
    val findRequest = MutableStateFlow<FindRequest?>(null)
    val shell = ShellState()

    internal val pullCache = PullCache()

    private val foregroundNow = MutableStateFlow(false)

    var foreground: Boolean
        get() = foregroundNow.value
        set(v) { foregroundNow.value = v }

    // In the background the stream still carries the open chat's tokens; the transcript is rebuilt only while the app shows.
    val transcript = TranscriptFeed(
        foregroundNow.flatMapLatest { up -> if (up) store.state.map { it.shownId to it.events } else emptyFlow() }
            .distinctUntilChanged { a, b -> a.first == b.first && a.second === b.second },
        viewModelScope,
    )

    val resolvedQuestions = MutableStateFlow(parseResolved(prefs.getString("questionsResolved", null)))

    val codexFilter = MutableStateFlow(prefs.getString("codexFilter", null) ?: "all")

    val writes = Writes(viewModelScope, { readOnly }, { notify(it) })

    val theme = MutableStateFlow(prefs.getString("theme", null) ?: "")
    val transcriptView = MutableStateFlow(prefs.getString("transcriptView", null) ?: "normal")
    val chatViews =
        MutableStateFlow(
            runCatching {
                protocolJson.decodeFromString(
                    chatViewsSer,
                    prefs.getString("chatTranscriptViews", null) ?: "{}"
                )
            }.getOrDefault(emptyMap())
        )
    val transcriptWidth = MutableStateFlow(prefs.getString("transcriptWidth", null) ?: "narrow")
    val codeFont = MutableStateFlow(prefs.getInt("codeFont", 13).also { codeFontSize = it })

    // When this phone last showed each chat, for the New line.
    fun leftAt(chat: String) = prefs.getLong("seen:$chat", 0L)

    fun leftChat(chat: String) = prefs.edit().putLong("seen:$chat", System.currentTimeMillis()).apply()

    // Set by the launch intent to check the screens without changing anything on the server beyond viewing a chat.
    var readOnly: Boolean
        get() = AppState.readOnly
        set(v) {
            val changed = AppState.readOnly != v
            AppState.readOnly = v
            // The server picks the phone for an alarm by the stream's readonly flag.
            if (changed) stream.start()
        }

    internal var workspaceAt = 0L
    internal val seenMarks = mutableMapOf<String, SeenMark>()

    internal val stream = EventStream(
        viewModelScope,
        url = { last ->
            val chat = store.wanted
            "${origin.value}/api/events?cid=$cid&client=phone" + (if (readOnly) "&readonly=1" else "") + (if (chat.isNotEmpty()) "&chat=${enc(chat)}" else "") + (if (last.isNotEmpty()) "&last=$last" else "")
        },
        onConnected = { up ->
            _connected.value = up
            if (!up) restart.value = null
            if (up) {
                viewModelScope.launch { refreshSettings() }
                viewModelScope.launch { refreshWorkspace(force = true) }
                refreshMcpGroups()
                flushOutbox()
            }
        },
        onData = { data -> runCatching { parseMessage(data) }.onSuccess { handle(it) } },
    )

    // A switch between Wi-Fi and mobile data leaves the old stream hanging, so it is reopened at once.
    private val netWatch = object : ConnectivityManager.NetworkCallback() {
        private var last: Network? = null
        override fun onAvailable(network: Network) {
            if (last != null && last != network && (foreground || wantsStream())) stream.start()
            last = network
        }
    }

    init { app.getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(netWatch) }

    override fun onCleared() {
        runCatching { app.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(netWatch) }
        notifier.waiting(WaitingSnapshot(), 0)
        notifier.running(emptyList())
        super.onCleared()
    }

    val granted = MutableStateFlow(notifier.granted())

    val wantsPermission = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    internal val liveLoaded = MutableStateFlow(false)

    // The chat a readonly check loaded from a file; kept in the live list the server sends.
    @Volatile internal var fixtureChat: LiveChat? = null

    init {
        viewModelScope.launch(Dispatchers.Default) {
            val minute = foregroundNow.flatMapLatest { up ->
                if (up) {
                    flow {
                        while (true) {
                            emit(
                                Unit
                            )
                            delay(60_000)
                        }
                    }
                } else {
                    emptyFlow()
                }
            }.onStart { emit(Unit) }
            val rows = combine(
                codex.state,
                minute,
                codexFilter
            ) { s, _, filter ->
                needsView(
                    s,
                    filter.takeIf { it != "all" },
                    System.currentTimeMillis()
                ).also { needed.value = it }.let { it.list.size to it.queue.size }
            }.distinctUntilChanged()
            val needs = rows.map { it.first }.distinctUntilChanged()
            launch {
                val chats = store.state.map {
                    Triple(
                        it.live,
                        it.shownId,
                        it.session?.mcp.orEmpty()
                    )
                }.distinctUntilChanged()
                combine(
                    chats,
                    workspace.map { it.seen }.distinctUntilChanged(),
                    mcpGroups,
                    rows
                ) { (live, shownId, mcp), seen, groups, (needsRows, replyRows) ->
                    appCounts(live.map { countChat(it, seen) }, shownId, 0, mcp, groups, needsRows, replyRows)
                }.collect { counts.value = it }
            }
            combine(
                store.state.map { waitingSnapshot(it.live) }.distinctUntilChanged(),
                liveLoaded,
                notifyOn,
                needs
            ) { snap, loaded, on, badge ->
                Triple(
                    snap,
                    loaded,
                    if (on) badge else -1
                )
            }.collect { (snap, loaded, badge) ->
                if (!loaded) return@collect
                WaitingStore.write(app, snap)
                WaitingWidget().updateAll(app)
                val (shownSnap, count) = waitingBadge(snap, badge)
                notifier.waiting(shownSnap, count)
            }
        }
    }

    init {
        viewModelScope.launch(Dispatchers.Default) {
            var since = emptyMap<String, Long>()
            // Null until the first pass, which also clears notes a killed process left behind.
            var shown: List<RunningNote>? = null
            var postedAt = 0L
            // The open permission id per chat, fetched again only when its request count changes.
            var asks = emptyMap<String, Pair<Int, String>>()
            // A link down for a minute clears the notes, so they do not claim a chat runs when nothing is known.
            val linkUp = _connected.transformLatest { up ->
                if (!up) delay(60_000)
                emit(up)
            }.distinctUntilChanged()
            combine(
                store.state.map { it.live }.distinctUntilChanged(),
                liveLoaded,
                notifyOn,
                granted,
                linkUp
            ) { live, loaded, on, ok, up -> if (loaded && on && ok && up) live else null }.collectLatest { live ->
                val notes = if (live == null) emptyList() else runningNotes(live, since, System.currentTimeMillis())
                since = notes.associate { it.chatId to it.since }
                val now = System.currentTimeMillis()
                // Notes time out so a dead process cannot leave them up; re-posting re-arms the timeout.
                if (!repostRunning(notes, shown, postedAt, now)) return@collectLatest
                asks = keptAsks(asks, notes)
                notifier.running(
                    notes.map { n ->
                        if (n.pending == 0) return@map n
                        val id = knownAsk(asks, n) ?: n.permissionId().also { asks = asks + (n.chatId to (n.pending to it)) }
                        n.copy(permissionId = id)
                    }
                )
                shown = notes
                postedAt = now
            }
        }
    }

    private suspend fun RunningNote.permissionId() = withContext(
        Dispatchers.IO
    ) { noticeAsk(api, Notice(NoticeKind.Approval, chatId, title, text)) }.permissionId

    fun refreshGranted() { granted.value = notifier.granted() }

    val muted = MutableStateFlow(prefs.getStringSet("muted", null)?.toSet() ?: emptySet())

    fun wantsStream() = notifyOn.value && notifier.granted()

    // A permission notification gets Allow and Deny, a question one Reply; the kind of request is read from the chat first.
    internal fun notify(n: Notice) {
        if (n.kind != NoticeKind.Approval) {
            return notifier.post(
                n,
                silentNotice(n.kind, LocalTime.now().let { it.hour * 60 + it.minute }, quietWindow(quietHours.value))
            )
        }
        viewModelScope.launch { notifier.post(withContext(Dispatchers.IO) { noticeAsk(api, n) }) }
    }

    private fun handle(m: ServerMessage) {
        if (m is ServerMessage.Live && !foreground && notifyOn.value) {
            notices(
                store.state.value.live,
                m.chats,
                mutedIds(muted.value, workspace.value.saved)
            ).forEach(::notify)
        }
        if (m is ServerMessage.Error) notify(m.text)
        if (m is ServerMessage.PhoneAlarm) setPhoneAlarm(m)
        if (m is ServerMessage.Findings) setFindings(m.review.target, m.review)
        if (m is ServerMessage.FileChanged) fileChanged.tryEmit(m.path)
        if (m is ServerMessage.Restarting) restart.value = m
        if (m is ServerMessage.RestartCancelled) {
            restart.value = null
            notify(m.text)
        }
        withFixture(m, fixtureChat, store.wanted)?.let(store::handle)
        store.state.value.session?.let { s ->
            val group = modelGroup(s.provider, providers.value)
            val list = modelsOf(group)
            s.models.takeIf { it.isNotEmpty() && it != list.value }?.let {
                list.value = it
                prefs.edit().putString(
                    modelsKey(group),
                    encodeModels(it)
                ).apply()
            }
        }
        if (m is ServerMessage.Live) {
            liveLoaded.value = true
            // A build chat that just started: the saved list is read again until it holds the chat.
            if (unlistedBuild(m.chats, workspace.value.saved) && System.currentTimeMillis() - workspaceAt >= BUILD_RETRY_MS) {
                refreshWorkspace(
                    force = true
                )
            }
            if (outbox.items.value.isNotEmpty() && System.currentTimeMillis() - flushFailedAt > FLUSH_RETRY_MS) flushOutbox()
        }
    }

    // The server picked this phone for an alarm. Android 10+ blocks a start from the background, so then the user gets a notification to tap.
    private fun setPhoneAlarm(m: ServerMessage.PhoneAlarm) {
        if (readOnly) return
        val plan = alarmPlan(m.time, m.day, ZonedDateTime.now())
        val result = when (plan) {
            is AlarmPlan.Refused -> phoneAlarmResultCmd(m.id, false, error = plan.error)
            is AlarmPlan.Set -> if (!foreground) {
                notifier.alarm(m.id, m.time, m.label, alarmIntent(plan, m.label))
                phoneAlarmResultCmd(m.id, true, notified = true, weekday = plan.weekday)
            } else {
                try {
                    app.startActivity(alarmIntent(plan, m.label).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    phoneAlarmResultCmd(m.id, true, weekday = plan.weekday)
                } catch (e: Exception) {
                    phoneAlarmResultCmd(m.id, false, error = alarmFailure(e))
                }
            }
        }
        viewModelScope.launch(Dispatchers.IO) { runCatching { api.send("", result) } }
    }

    private fun showChat(s: ChatStore, id: String) {
        s.show(id)
        viewModelScope.launch { s.fill(id) }
    }

    private fun draftKeyOf(chat: String) = draftKey(
        chat,
        store.state.value.live.firstOrNull { it.id == chat }?.sessionId
    )

    // A draft saved under the live id before the chat had a session id is still read until the next write moves it.
    fun draft(chat: String) = drafts.get(draftKeyOf(chat)).ifEmpty { drafts.get(chat) }

    fun draftOfSession(sessionId: String) = drafts.get(sessionId)

    fun setDraft(chat: String, text: String) {
        val key = draftKeyOf(chat)
        drafts.set(key, text)
        if (key != chat && drafts.get(chat).isNotEmpty()) drafts.set(chat, "")
    }

    // The title a chat had when it was last saved to disk, for showing it offline.
    fun savedTitle(chat: String) = titles.get(chat)

    fun savedChats() = titles.list()

    fun cancelQueued(id: String) = outbox.cancel(id)

    internal fun flushOutbox() {
        if (readOnly || flushing?.isActive == true) return
        flushing = viewModelScope.launch {
            liveLoaded.first { it }
            val err = outbox.flush { q ->
                val running = store.state.value.let { s ->
                    (if (s.shownId == q.chat) s.session?.running else null) ?: s.live.firstOrNull {
                        it.id == q.chat
                    }?.running
                } == true
                val body = if (running && q.steer) steerCmd(q.text, q.id) else promptCmd(q.text, running, q.id, q.voice)
                send(body, q.chat)
            }
            if (err != null) {
                notify(err)
                flushFailedAt = System.currentTimeMillis()
            }
        }
    }

    // Keeps a stream that had a ping in the last 25 s when the app comes back, so it does not download everything again.
    fun connect() { if (!_connected.value || System.currentTimeMillis() - stream.lastSeen > 25_000) stream.start() }

    fun disconnect() {
        liveLoaded.value = false
        stream.stop()
    }

    fun retry() = stream.start()

    fun open(id: String) {
        saved[CHAT_KEY] = id
        showChat(store, id)
        markSeen(store.state.value.live.firstOrNull { it.id == id }?.sessionId)
        if (_connected.value) post(viewCmd(id), id, viewing = true)
    }

    // Opens a saved session; true once its chat is shown.
    suspend fun openSaved(sessionId: String): Boolean {
        val live = store.state.value.live
        val rows = rowsById(workspace.value.saved)
        val chat = live.firstOrNull { it.sessionId == sessionId } ?: live.firstOrNull { rows.rowId(it.sessionId) == sessionId }
        if (chat != null) {
            open(chat.id)
            return true
        }
        if (readOnly) {
            notify(READ_ONLY_OPEN)
            return false
        }
        markSeen(sessionId)
        return switchTo(openSessionCmd(sessionId)) != null
    }

    // Sends a command that makes the server show another chat and waits for that chat's init.
    internal suspend fun switchTo(body: String): String? {
        if (withTimeoutOrNull(10_000) { liveLoaded.first { it } } == null) return null
        val from = store.wanted
        store.expectSwitch()
        post(body, from)
        val s =
            withTimeoutOrNull(
                15_000
            ) { store.state.first { s -> store.wanted != from && s.settled && s.shownId == store.wanted } }
        if (s == null) {
            store.cancelSwitch()
            return null
        }
        saved[CHAT_KEY] = s.shownId
        markSeen(s.session?.sessionId)
        return s.shownId
    }

    val chatSegment = MutableStateFlow(prefs.getString("chatSegment", null) ?: WORK)

    internal var asking = false

    fun close() = store.close()

    fun setFindings(target: String, review: ReviewFindings?) {
        findings.value = if (review == null) findings.value - target else findings.value + (target to review)
    }

    // Sends a prompt to the chat on screen and shows the chat (web ui/util.ts askChat).
    fun askChat(text: String) {
        val chat = store.wanted
        submit(text, false) { notify("That did not reach the chat") }
        if (!readOnly) link.value = DeepLink(chat = chat)
    }

    // Puts a prompt in the composer of the chat on screen and shows the chat, without sending it.
    fun draftPrompt(text: String) {
        val chat = store.wanted
        appendDraft(chat, text)
        link.value = DeepLink(chat = chat)
    }

    // Adds a sent prompt to the composer of a chat that is already on screen (web agentview:insert).
    fun useAgain(chat: String, text: String) {
        appendDraft(chat, text)
        composerFocus.tryEmit(chat)
    }

    // Adds an uploaded file's [Image: path] marker to a chat's draft, as an attachment chip (web agentview:attach).
    fun attachToDraft(chat: String, mark: String) {
        val s = no.pradhan.agentview.nativeapp.chat.splitMarks(draft(chat))
        setDraft(chat, no.pradhan.agentview.nativeapp.chat.joinMarks(s.body, s.marks + mark))
        draftChanged.tryEmit(chat)
    }

    private fun appendDraft(chat: String, text: String) {
        setDraft(chat, appendPrompt(draft(chat), text))
        draftChanged.tryEmit(chat)
    }

    // The chat the workspace pages act on: the one on screen, else the server's last viewed chat.
    val pageChat: String get() = store.state.value.shownId
}
