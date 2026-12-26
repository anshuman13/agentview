package no.pradhan.agentview.nativeapp.app.hub

import android.app.Application
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import io.github.anshuman13.tilework.SNACK_MS
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import no.pradhan.agentview.nativeapp.WaitingStore
import no.pradhan.agentview.nativeapp.WaitingWidget
import no.pradhan.agentview.nativeapp.app.AlarmPlan
import no.pradhan.agentview.nativeapp.app.AppCounts
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.History
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.ShellState
import no.pradhan.agentview.nativeapp.app.WaitingSnapshot
import no.pradhan.agentview.nativeapp.app.alarmFailure
import no.pradhan.agentview.nativeapp.app.alarmIntent
import no.pradhan.agentview.nativeapp.app.alarmPlan
import no.pradhan.agentview.nativeapp.app.answeredChats
import no.pradhan.agentview.nativeapp.app.appCounts
import no.pradhan.agentview.nativeapp.app.countChat
import no.pradhan.agentview.nativeapp.app.historyOf
import no.pradhan.agentview.nativeapp.app.keptOf
import no.pradhan.agentview.nativeapp.app.push.pushOf
import no.pradhan.agentview.nativeapp.app.share.SharedItem
import no.pradhan.agentview.nativeapp.app.share.clearLeft
import no.pradhan.agentview.nativeapp.app.share.outboxOf
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.app.update.UpdateInstaller
import no.pradhan.agentview.nativeapp.app.update.UpdateState
import no.pradhan.agentview.nativeapp.app.waitingSnapshot
import no.pradhan.agentview.nativeapp.chat.ChatStore
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.RecentChats
import no.pradhan.agentview.nativeapp.chat.StoreState
import no.pradhan.agentview.nativeapp.chat.allwork.AllWork
import no.pradhan.agentview.nativeapp.chat.composer.BoxFiles
import no.pradhan.agentview.nativeapp.chat.composer.KeptReplies
import no.pradhan.agentview.nativeapp.chat.composer.draftKey
import no.pradhan.agentview.nativeapp.chat.encodeModels
import no.pradhan.agentview.nativeapp.chat.find.GoTo
import no.pradhan.agentview.nativeapp.chat.modelGroup
import no.pradhan.agentview.nativeapp.chat.modelsKey
import no.pradhan.agentview.nativeapp.chat.start.NewChatDraft
import no.pradhan.agentview.nativeapp.chat.transcript.ChatPlaces
import no.pradhan.agentview.nativeapp.chat.transcript.Shown
import no.pradhan.agentview.nativeapp.chat.transcript.TranscriptFeed
import no.pradhan.agentview.nativeapp.chat.work.WholeOutputs
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.ReplyDesk
import no.pradhan.agentview.nativeapp.codex.SendWait
import no.pradhan.agentview.nativeapp.codex.Unsaved
import no.pradhan.agentview.nativeapp.codex.board.BoardPlace
import no.pradhan.agentview.nativeapp.codex.board.SketchChanges
import no.pradhan.agentview.nativeapp.codex.meetings.parseResolved
import no.pradhan.agentview.nativeapp.codex.overview.AskSend
import no.pradhan.agentview.nativeapp.codex.plan.DayPlan
import no.pradhan.agentview.nativeapp.codex.setup.SetupApi
import no.pradhan.agentview.nativeapp.codex.setup.SetupState
import no.pradhan.agentview.nativeapp.codex.tasks.KeptWords
import no.pradhan.agentview.nativeapp.codex.thread.DraftChange
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.net.ChatTitles
import no.pradhan.agentview.nativeapp.net.Drafts
import no.pradhan.agentview.nativeapp.net.EventStream
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.ModelInfo
import no.pradhan.agentview.nativeapp.net.NOT_CONNECTED
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.net.READ_ONLY_OPEN
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.net.SavedPrompts
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.TranscriptDisk
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.openSessionCmd
import no.pradhan.agentview.nativeapp.net.parseMessage
import no.pradhan.agentview.nativeapp.net.phoneAlarmResultCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.sharedHttp
import no.pradhan.agentview.nativeapp.net.viewCmd
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.all.ArchivedDeeds
import no.pradhan.agentview.nativeapp.sessions.rowId
import no.pradhan.agentview.nativeapp.sessions.rowsById
import no.pradhan.agentview.nativeapp.sessions.unlistedBuild
import no.pradhan.agentview.nativeapp.ui.TextSize
import no.pradhan.agentview.nativeapp.ui.codeFontSize
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.transcriptText
import no.pradhan.agentview.nativeapp.workspace.Findings
import no.pradhan.agentview.nativeapp.workspace.appendPrompt
import java.io.File
import java.time.ZonedDateTime
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

const val DEFAULT_ORIGIN = "http://localhost:7777"
const val WORKSPACE_MIN_AGE_MS = 30_000L
const val BUILD_RETRY_MS = 3_000L
const val DEFAULT_CODE_FONT = 13
private const val CHAT_KEY = "chat"
private const val HISTORY_KEY = "history"
private const val FLUSH_RETRY_MS = 15_000L
private const val LIVE_WAIT_MS = 10_000L
private const val SWITCH_WAIT_MS = 15_000L
private const val STALE_STREAM_MS = 25_000L

private const val NOT_ON_PHONE = "The change could not be saved on this phone."

class Undoable(val text: String, val ms: Long, val undo: (() -> Unit)?, val action: String = "Undo") {
    constructor(text: String, undo: (() -> Unit)?) : this(text, SNACK_MS, undo)
}

@OptIn(ExperimentalCoroutinesApi::class)
class Hub(internal val app: Application, private val saved: SavedStateHandle) : AndroidViewModel(app) {
    internal val prefs = app.getSharedPreferences("agentview", 0)

    internal val cid = UUID.randomUUID().toString()

    val client = sharedHttp

    private val disk = TranscriptDisk(File(app.filesDir, "transcripts"))

    val drafts = Drafts(PrefsKeyValue(prefs))

    val fresh = NewChatDraft(PrefsKeyValue(prefs))

    internal val boxFiles = BoxFiles(this)

    internal val keptReplies = KeptReplies(PrefsKeyValue(prefs))

    val unsaved = Unsaved(PrefsKeyValue(prefs))

    val savedPrompts = SavedPrompts(PrefsKeyValue(prefs))

    val portfolio = no.pradhan.agentview.nativeapp.finance.PortfolioPref()
    val companiesView = no.pradhan.agentview.nativeapp.finance.CompaniesPref(PrefsKeyValue(prefs))
    val priceScale = no.pradhan.agentview.nativeapp.finance.ScalePref(PrefsKeyValue(prefs))

    val board = BoardPlace(PrefsKeyValue(prefs))

    val dayPlan = DayPlan(PrefsKeyValue(prefs))

    val newWords = KeptWords(PrefsKeyValue(prefs))

    val sketchChanges = SketchChanges(drafts)

    private val titles = ChatTitles(PrefsKeyValue(prefs))

    internal var flushing: Job? = null

    internal var flushFailedAt = 0L

    val store: ChatStore = ChatStore(
        persist = { id, e ->
            val title = store.state.value.live.firstOrNull { it.id == id }?.title
            viewModelScope.launch(Dispatchers.IO) {
                attempt {
                    val name = title ?: titles.get(id)
                    if (disk.save(id, name, e)) titles.set(id, name)
                }
            }
        },
        restore = { id -> disk.load(id)?.let { RecentChats.Entry(it.events, it.earlier) } },
    ).also { s -> saved.get<String>(CHAT_KEY)?.takeIf { it.isNotEmpty() }?.let { showChat(s, it) } }

    val outputs = WholeOutputs(viewModelScope) { chat, step ->
        api.output(chat ?: store.state.value.shownId, step)
    }

    val allWork = AllWork { api.work(it) }

    val notifier = Notifier(app)

    val push = pushOf(app)

    val modelLists = mutableMapOf<String, MutableStateFlow<List<ModelInfo>>>()

    val voiceRequest = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    val fileChanged = MutableSharedFlow<String>(extraBufferCapacity = 8)

    val sketchDrawn = MutableSharedFlow<ServerMessage.Sketch>(extraBufferCapacity = 8)

    val draftChanged = MutableSharedFlow<String>(extraBufferCapacity = 1)

    // The chats where you denied a request and have not said why yet, with the requests that were open then.
    val denied = MutableStateFlow<Map<String, Set<String>>>(emptyMap())

    // The chat you last answered while it was open.
    val answered = MutableStateFlow<String?>(null)

    val composerFocus = MutableSharedFlow<String>(extraBufferCapacity = 1)

    // The chat whose box takes the cursor once it is on screen.
    val focusOnOpen = MutableStateFlow<String?>(null)

    // The integrations the server's settings file turns on (shared/protocol.ts PublicSettings).
    val deploy = MutableStateFlow(false)

    val providers = MutableStateFlow<List<ProviderOption>>(emptyList())

    val defaultProvider = MutableStateFlow("claude")

    val featureUse = MutableStateFlow(false)

    val hiddenFeatures = MutableStateFlow<List<String>>(emptyList())

    val origin = MutableStateFlow(prefs.getString("origin", null) ?: DEFAULT_ORIGIN)

    val outbox = outboxOf(app)

    init {
        viewModelScope.launch(Dispatchers.IO) { attempt { clearLeft(app, outbox.items.value.flatMap { it.files }) } }
    }

    internal val _connected = MutableStateFlow(false)

    val connected: StateFlow<Boolean> = _connected

    val notice = MutableStateFlow<String?>(null)

    fun notify(text: String, undo: (() -> Unit)? = null) {
        if (undo == null) notice.value = text else undoable.tryEmit(Undoable(text, undo))
    }

    // A pending server restart (its waitingOn list, null from an older server); cleared when the link drops or it is
    // cancelled.
    val restart = MutableStateFlow<ServerMessage.Restarting?>(null)

    // The in-app update (app/update, HubUpdate.kt), from GET /api/apk/version on start and resume and app_update.
    val update = MutableStateFlow<UpdateState>(UpdateState.Hidden)
    internal var updateCheckedAt = 0L
    internal var updateName: String? = null
    internal val installer by lazy { UpdateInstaller(app, client) }

    init { watchInstaller() }

    val link = MutableStateFlow<DeepLink?>(null)
    internal var following: Job? = null
    internal var lookingUp: Job? = null
    val sketchSlug = MutableStateFlow<String?>(null)

    // finance?symbol= and finance?view=markets: the Finance page opens that stock page or that tab.
    val financeLink = MutableStateFlow<DeepLink?>(null)

    // An MCP server or tool picked on the MCP page; the next composer shown adds it as a use chip.
    val termId = MutableStateFlow<String?>(null)

    // Review findings by folder and target, a PR number or "local".
    val findings = MutableStateFlow<Map<Pair<String, String>, ReviewFindings>>(emptyMap())

    // The last review each chat did.
    val chatFindings = MutableStateFlow<Map<String, ReviewFindings>>(emptyMap())

    val workspace = MutableStateFlow(Workspace())

    // The saved chats were asked for while the Mac answered, so an empty list means there are none.
    val chatsRead = MutableStateFlow(false)

    // The last read of them failed and there are none from before.
    val chatsFailed = MutableStateFlow(false)

    // The archived chats (/api/sessions/bin) for the All chats page; null until they are read.
    val bin = MutableStateFlow<List<BinnedSession>?>(null)
    val binFailed = MutableStateFlow(false)
    val archived = ArchivedDeeds(this)

    // The services hidden on the MCP page (/api/mcp/groups); the counts leave them out.
    val mcpGroups = MutableStateFlow<Map<String, String>>(emptyMap())

    // Every badge number (app/CountsLogic.kt), from the chats and the MCP servers.
    val counts = MutableStateFlow(AppCounts())

    val loadingEarlier = MutableStateFlow(false)

    // The Mordin ask bar's draft and uploads live here, so a photo that finishes after the bar left (camera, page
    // switch) still lands in it.
    val codexDraft = saved.getStateFlow("codexDraft", "")

    fun setCodexDraft(text: String) { saved["codexDraft"] = text }

    val codexUploads = MutableStateFlow(0)
    val askSend = MutableStateFlow(AskSend())

    val api = Api({ origin.value }, client)

    val codex =
        CodexStore(
            viewModelScope,
            api::assistantChanges,
            api::assistantSync,
            { !readOnly },
            { notify(it) },
            cache = File(app.filesDir, "codex-rows.json"),
            unsaved = { retry -> undoable.tryEmit(Undoable(NOT_ON_PHONE, SNACK_MS, retry, "Retry")) }
        )

    init { viewModelScope.launch { codex.restore() } }

    val setup = SetupState(viewModelScope, SetupApi(api))

    // The notification kinds that are on, read from Android's channels; notifyOn is any of them.
    val noticesOn = MutableStateFlow(notifier.kindsOn())
    val notifyOn = MutableStateFlow(noticesOn.value.isNotEmpty())
    val quietHours = MutableStateFlow(prefs.getString("quietHours", "") ?: "")

    val shared = MutableStateFlow<SharedItem?>(null)

    val undoable = MutableSharedFlow<Undoable>(extraBufferCapacity = 1)
    val undoAsk = MutableStateFlow<UndoAsk?>(null)

    val showTurn = MutableStateFlow<String?>(null)

    // The message Find opens the chat at, once the transcript has it.
    val goTo = MutableStateFlow<GoTo?>(null)

    // The prompt a tap in the chat's header goes to: set while its messages load, cleared once the transcript shows it.
    val jumpTurn = MutableStateFlow<String?>(null)
    val findRequest = MutableStateFlow<FindRequest?>(null)
    val shell = ShellState()

    // Where each chat was being read, for when it opens again, also after a restart.
    val places = ChatPlaces(PrefsKeyValue(prefs)) { draftKeyOf(it) }

    // Where you are and the way back, kept when Android stops the app.
    private val _history = MutableStateFlow(historyOf(saved[HISTORY_KEY]))
    val history: StateFlow<History> = _history

    fun move(step: (History) -> History) {
        _history.value = step(_history.value)
        saved[HISTORY_KEY] = _history.value.encode()
    }

    // The chat a reply's Ask on the side asks in.
    val askSide = MutableStateFlow<String?>(null)

    internal val pullCache = PullCache()

    internal val foregroundNow = MutableStateFlow(false)

    var foreground: Boolean
        get() = foregroundNow.value
        set(v) {
            foregroundNow.value = v
            AppState.foreground = v
            // Android can stop the app before the seconds of an Undo are over.
            if (!v) answers.sendAll()
        }

    val answers = HeldAnswers(viewModelScope) { if (!replies.last.wrong(it)) notify(it) }

    // In the background the stream still carries the open chat's tokens; the transcript is rebuilt only while the app
    // shows.
    val transcript = feedOf { Shown(it.shownId, it.shown, it.part != null) }

    // The newest messages while an older part shows, for what the chat screens say of the chat now.
    val newest = feedOf { Shown(it.shownId, if (it.part == null) emptyList() else it.events) }

    private fun feedOf(shown: (StoreState) -> Shown) = TranscriptFeed(
        foregroundNow.flatMapLatest { up -> if (up) store.state.map(shown) else emptyFlow() }
            .distinctUntilChanged { a, b -> a.chat == b.chat && a.events === b.events },
        viewModelScope,
    )

    val resolvedQuestions = MutableStateFlow(parseResolved(prefs.getString("questionsResolved", null)))

    val codexFilter = MutableStateFlow(prefs.getString("codexFilter", null) ?: "all")

    val writes = Writes(viewModelScope, { readOnly }, { notify(it) })

    internal val replies = ReplyDesk(
        SendWait(viewModelScope, PrefsKeyValue(prefs)),
        DraftChange(viewModelScope, codex, writes::allowed, { r, draft, text ->
            api.changeDraft(r.profile, r.id, draft, text)
        })
    )

    init { replies.wait.cutOff()?.let { notify(it) } }

    val theme = MutableStateFlow(prefs.getString("theme", null) ?: "")

    // The id of a theme of Tilework, or empty for the one Mekk opens in.
    val look = MutableStateFlow(prefs.getString("look", null) ?: "")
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
    val codeFont = MutableStateFlow(prefs.getInt("codeFont", DEFAULT_CODE_FONT).also { codeFontSize = it })

    init {
        codeWrap = prefs.getBoolean("codeWrap", false)
        val text = prefs.getString("transcriptText", null)
        transcriptText = TextSize.entries.firstOrNull { it.key == text } ?: TextSize.Medium
    }

    fun leftAt(chat: String) = prefs.getLong("seen:$chat", 0L)

    fun leftChat(chat: String) {
        prefs.edit().putLong("seen:$chat", System.currentTimeMillis()).apply()
        places.save()
    }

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

    // The marks that came while the saved list was being read, as its answer may be older.
    internal val newMarks = ConcurrentHashMap<String, ServerMessage.Seen>()

    internal val reconnectRefresh = ReconnectRefresh()

    // A chat that was opened while the link was down is asked for whole: to go on from the last event leaves it out.
    internal fun eventsUrl(last: String): String {
        val chat = store.wanted
        val resumes = last.isNotEmpty() && (chat.isEmpty() || store.state.value.settled)
        return "${origin.value}/api/events?cid=$cid&client=phone" +
            (if (readOnly) "&readonly=1" else "") +
            (if (chat.isNotEmpty()) "&chat=${enc(chat)}" else "") +
            (if (resumes) "&last=$last" else "")
    }

    internal val stream = EventStream(
        viewModelScope,
        url = ::eventsUrl,
        onConnected = { up ->
            _connected.value = up
            if (!up) restart.value = null
            if (up) {
                push.sendSoon()
                reconnectRefresh.onConnected(
                    refresh = {
                        viewModelScope.launch { refreshSettings() }
                        viewModelScope.launch { refreshWorkspace(force = true) }
                        refreshMcpGroups()
                        viewModelScope.launch { learnMac() }
                    },
                    flush = {
                        flushOutbox()
                        if (!readOnly) viewModelScope.launch(Dispatchers.IO) { keptOf(app).sendAll() }
                    },
                    server = origin.value,
                )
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
        notifier.waiting(WaitingSnapshot())
        notifier.running(emptyList(), origin.value)
        super.onCleared()
    }

    val granted = MutableStateFlow(notifier.granted())

    val wantsPermission = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    internal val liveLoaded = MutableStateFlow(false)

    // The chat a readonly check loaded from a file; kept in the live list the server sends.
    @Volatile internal var fixtureChat: LiveChat? = null

    init {
        viewModelScope.launch(Dispatchers.Default) {
            launch {
                val chats = store.state.map {
                    Triple(
                        it.live,
                        it.shownId,
                        it.session?.mcp.orEmpty()
                    )
                }.distinctUntilChanged()
                combine(chats, mcpGroups, shell.chatShows) { (live, shownId, mcp), groups, shows ->
                    appCounts(live.map(::countChat), if (shows) shownId else "", 0, mcp, groups)
                }.collect { counts.value = it }
            }
            combine(
                store.state.map { waitingSnapshot(it.live) }.distinctUntilChanged(),
                liveLoaded,
                noticesOn.map { NoticeKind.Approval in it }.distinctUntilChanged()
            ) { snap, loaded, on -> Triple(snap, loaded, on) }.collect { (snap, loaded, on) ->
                if (!loaded) return@collect
                WaitingStore.write(app, snap)
                WaitingWidget().updateAll(app)
                notifier.waiting(if (on) snap else WaitingSnapshot())
            }
        }
    }

    init {
        watchRunning()
        watchPaused()
        watchChannels()
        watchSeen()
    }

    // The server's list, held here so a notice before the first answer respects it.
    val muted = MutableStateFlow(prefs.getStringSet("muted", null)?.toSet() ?: emptySet())

    init { keepMuted() }

    fun wantsStream() = notifyOn.value && notifier.granted()

    private fun handle(m: ServerMessage) {
        if (!foreground) noticesFor(m).forEach { notify(it) }
        if (m is ServerMessage.Live) notifier.answered(answeredChats(store.state.value.live, m.chats))
        if (m is ServerMessage.Error) notify(m.text)
        if (m is ServerMessage.PhoneAlarm) setPhoneAlarm(m)
        if (m is ServerMessage.LookAtPage) tellOpenPage(m)
        if (m is ServerMessage.Findings) setFindings(m.review.repo, m.review.target, m.review)
        if (m is ServerMessage.FileChanged) fileChanged.tryEmit(m.path)
        if (m is ServerMessage.Sketch) sketchDrawn.tryEmit(m)
        if (m is ServerMessage.Restarting) restart.value = m
        if (m is ServerMessage.Seen) setMark(m)
        if (m is ServerMessage.Pins) setPins(m)
        if (m is ServerMessage.AppUpdate) checkUpdate(force = true)
        if (m is ServerMessage.RestartCancelled) {
            restart.value = null
            notify(m.text)
        }
        val open = store.state.value.live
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
            val retryDue = System.currentTimeMillis() - workspaceAt >= BUILD_RETRY_MS
            // A chat that closed is only in the saved list from now on, with its marks and its last time.
            val closed = open.any { c -> c.sessionId != null && m.chats.none { it.id == c.id } }
            if (closed || (unlistedBuild(m.chats, workspace.value.saved) && retryDue)) refreshWorkspace(force = true)
            val flushDue = System.currentTimeMillis() - flushFailedAt > FLUSH_RETRY_MS
            if (outbox.waits(origin.value) && flushDue) flushOutbox()
        }
    }

    // The server picked this phone for an alarm. Android 10+ blocks a start from the background, so then the user gets
    // a notification to tap.
    private fun setPhoneAlarm(m: ServerMessage.PhoneAlarm) {
        if (readOnly) return
        val plan = if (!foreground && NoticeKind.Approval !in noticesOn.value) {
            AlarmPlan.Refused("the phone's notifications are off, so it cannot ask to set the alarm")
        } else {
            alarmPlan(m.time, m.day, ZonedDateTime.now())
        }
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
        viewModelScope.launch(Dispatchers.IO) { attempt { api.send("", result) } }
    }

    private fun showChat(s: ChatStore, id: String) {
        s.show(id)
        viewModelScope.launch { s.fill(id) }
    }

    private fun draftKeyOf(chat: String) = draftKey(
        chat,
        store.state.value.live.firstOrNull { it.id == chat }?.sessionId
    )

    fun draft(chat: String) = drafts.get(draftKeyOf(chat)).ifEmpty { drafts.get(chat) }

    fun draftOfSession(sessionId: String) = drafts.get(sessionId)

    fun setDraft(chat: String, text: String) {
        val key = draftKeyOf(chat)
        drafts.set(key, text)
        if (key != chat && drafts.get(chat).isNotEmpty()) drafts.set(chat, "")
    }

    fun savedTitle(chat: String) = titles.get(chat)

    fun savedChats() = titles.list()

    internal fun flushOutbox() {
        if (readOnly || flushing?.isActive == true) return
        flushing = viewModelScope.launch {
            do {
                liveLoaded.first { it }
                val mac = origin.value
                val errs = outbox.flush(origin::value, ::sendQueued)
                if (errs.isNotEmpty()) notify(errs.joinToString("\n"))
                // Another Mac was picked meanwhile, and its messages wait too.
                val moved = mac != origin.value
                flushFailedAt = if (errs.isEmpty() || moved) 0L else System.currentTimeMillis()
            } while (moved)
        }
    }

    // Keeps a stream that had a ping in the last 25 s when the app comes back, so it does not download everything
    // again.
    fun connect() {
        if (!_connected.value || System.currentTimeMillis() - stream.lastSeen > STALE_STREAM_MS) stream.start()
    }

    fun disconnect() {
        liveLoaded.value = false
        stream.stop()
    }

    fun retry() {
        reconnectRefresh.force()
        stream.start()
    }

    fun open(id: String) {
        saved[CHAT_KEY] = id
        showChat(store, id)
        if (_connected.value) post(viewCmd(id), id, viewing = true)
    }

    // Opens the chat of a session that is open on the server.
    internal fun openLive(sessionId: String): Boolean {
        val live = store.state.value.live
        val rows = rowsById(workspace.value.saved)
        val chat = live.firstOrNull { it.sessionId == sessionId }
            ?: live.firstOrNull { rows.rowId(it.sessionId) == sessionId }
            ?: return false
        open(chat.id)
        return true
    }

    suspend fun openSaved(sessionId: String): Boolean {
        if (openLive(sessionId)) return true
        if (readOnly) {
            notify(READ_ONLY_OPEN)
            return false
        }
        return switchTo(openSessionCmd(sessionId)) != null
    }

    internal suspend fun switchTo(body: String): String? {
        if (withTimeoutOrNull(LIVE_WAIT_MS) { liveLoaded.first { it } } == null) return null
        val from = store.wanted
        store.expectSwitch()
        post(body, from)
        return switched(from)
    }

    // The chat the server opened for the command, else why there is none.
    internal suspend fun startChat(body: String): Pair<String?, String> {
        if (withTimeoutOrNull(LIVE_WAIT_MS) { liveLoaded.first { it } } == null) return null to NOT_CONNECTED
        val from = store.wanted
        store.expectSwitch()
        // The answer can be lost after the chat opened.
        val why = trySend(body, from)?.text?.takeIf { store.wanted == from }
        if (why != null) store.cancelSwitch()
        return (if (why == null) switched(from) else null) to (why ?: "The chat did not open")
    }

    private suspend fun switched(from: String): String? {
        val s =
            withTimeoutOrNull(
                SWITCH_WAIT_MS
            ) { store.state.first { s -> store.wanted != from && s.settled && s.shownId == store.wanted } }
        if (s == null) {
            store.cancelSwitch()
            return null
        }
        saved[CHAT_KEY] = s.shownId
        return s.shownId
    }

    internal var asking = false

    fun close() = store.close()

    fun setFindings(cwd: String, target: String, review: ReviewFindings?) {
        val of = cwd to target
        findings.value = if (review == null) findings.value - of else findings.value + (of to review)
        val chat = review?.chat ?: return
        if (review.at >= (chatFindings.value[chat]?.at ?: 0)) chatFindings.value += chat to review
    }

    fun showChat(chat: String) {
        link.value = DeepLink(chat = chat, transcript = true)
    }

    // Sends a prompt to the chat on screen and shows the chat.
    fun askChat(text: String) {
        val chat = store.wanted
        submit(text, false) { notify("That did not reach the chat") }
        if (!readOnly) showChat(chat)
    }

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
        val s = no.pradhan.agentview.nativeapp.chat.composer.splitMarks(draft(chat))
        setDraft(chat, no.pradhan.agentview.nativeapp.chat.composer.joinMarks(s.body, s.marks + mark))
        draftChanged.tryEmit(chat)
    }

    private fun appendDraft(chat: String, text: String) {
        setDraft(chat, appendPrompt(draft(chat), text))
        draftChanged.tryEmit(chat)
    }

    // The chat the workspace pages act on: the one on screen, else the server's last viewed chat.
    val pageChat: String get() = store.state.value.shownId
}
