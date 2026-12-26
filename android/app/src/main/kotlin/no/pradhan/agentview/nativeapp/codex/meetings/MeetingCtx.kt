package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.focus.FocusRequester
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.DigestGroup
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions

// Where a tap on a meeting's row leads. all is the page with every meeting.
internal class MeetingRoutes(
    val open: (Row) -> Unit,
    val notes: (Row) -> Unit,
    val person: (String) -> Unit,
    val all: () -> Unit
)

// What the parts of a meeting's page share.

// Where the page leads.
internal class MeetingMoves(
    val back: () -> Unit,
    val meeting: (Row) -> Unit,
    val person: (String) -> Unit,
    val series: (String) -> Unit,
    val task: (Row) -> Unit
)

internal class MeetingCtx(
    val hub: Hub,
    val st: CodexState,
    val m: Row,
    val now: Long,
    val actions: TaskActions,
    val ops: CodexOps,
    val to: MeetingMoves
)

// The meeting as the page shows it. all is every action it left, prep what is known before it.
internal class MeetingView(
    val state: MState,
    val all: List<Row>,
    val prep: MeetingPrep?,
    val room: String?,
    val notes: HeldField,
    val folds: MeetingFolds,
    val transcript: Transcript
)

internal class MeetingPrep(
    val waits: Waits,
    val prior: List<Prior>,
    val tasks: List<Row>,
    val questions: List<Question>,
    val groups: List<DigestGroup>,
    val dm: Row?
)

// text is null while it loads, and holds null when none was kept.
internal class Transcript(val text: Result<String?>?, val reload: () -> Unit)

// starts holds how many matches are before each line, and at the end how many there are.
internal class MarkedTranscript(val lines: List<List<Segment>>, val starts: List<Int>) {
    val count get() = starts.last()

    // Where the line with a match is, counted back from the last line, which is 1.
    fun fromEnd(match: Int) = lines.size - starts.indexOfLast { it <= match }
}

internal const val MORE = "more"
internal const val PIN = "pin"
internal const val CONTEXT = "context"
internal const val UNASSIGNED = "unassigned"
internal const val NOT_YOURS = "not-yours"
internal const val TRANSCRIPT = "transcript"

// Which parts are open, what is typed in them, and whether the transcript is being read again.
internal class MeetingFolds(
    openS: MutableState<List<String>>,
    actionS: MutableState<String>,
    queryS: MutableState<String>,
    matchS: MutableIntState,
    jumpS: MutableState<Boolean>,
    readingS: MutableState<Boolean>
) {
    private var opened by openS
    var newAction by actionS

    // The search in the transcript and the match it is at, -1 for none. jump is a match still to scroll to.
    var query by queryS
    var match by matchS
    var jump by jumpS
    var reading by readingS

    fun isOpen(key: String) = key in opened

    fun toggle(key: String) { opened = if (key in opened) opened - key else opened + key }
}

@Composable
internal fun rememberMeetingFolds(key: String, said: String?) = MeetingFolds(
    rememberSaveable(key) { mutableStateOf<List<String>>(if (said == null) emptyList() else listOf(MORE, TRANSCRIPT)) },
    rememberSaveable(key) { mutableStateOf("") },
    rememberSaveable(key) { mutableStateOf(said.orEmpty()) },
    rememberSaveable(key) { mutableIntStateOf(-1) },
    rememberSaveable(key) { mutableStateOf(said != null) },
    remember(key) { mutableStateOf(false) }
)

@Composable
internal fun rememberTranscript(hub: Hub, m: Row, done: Boolean): Transcript {
    var text by remember(m.key) { mutableStateOf<Result<String?>?>(null) }
    var tries by remember(m.key) { mutableIntStateOf(0) }
    LaunchedEffect(m.key, done, m.str("summary"), tries) {
        if (done) text = hub.meetings.transcript(m.profile, m.id)
    }
    return Transcript(text) {
        text = null
        tries++
    }
}

// Notes that were there once stay on the page while they are cleared.
@Composable
internal fun rememberNotesShown(m: Row, notes: HeldField): MutableState<Boolean> {
    val written = !m.str("notes").isNullOrEmpty() || notes.typed.isNotEmpty()
    val shown = rememberSaveable(m.key) { mutableStateOf(written) }
    LaunchedEffect(written) { if (written) shown.value = true }
    return shown
}

internal const val NOTES_KEY = "my-notes"
internal const val DECISIONS_KEY = "text-Decisions"

internal class MeetingScroll(
    val list: LazyListState,
    val notes: FocusRequester,
    private val scope: CoroutineScope
) {
    // k counts back from the last item, the space at the end of the page.
    fun fromEnd(k: Int) {
        scope.launch { list.animateScrollToItem(list.layoutInfo.totalItemsCount - 1 - k) }
    }

    fun toDecisions() {
        scope.launch {
            withFrameNanos { }
            list.scrollToKey(DECISIONS_KEY)
        }
    }

    fun toNotes() {
        scope.launch {
            withFrameNanos { }
            if (list.scrollToKey(NOTES_KEY)) notes.requestFocus()
        }
    }
}

private suspend fun LazyListState.scrollToKey(key: Any): Boolean {
    var found = layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
    while (found == null && canScrollForward) {
        val last = layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: break
        scrollToItem(maxOf(last, firstVisibleItemIndex + 1))
        found = layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
    }
    found?.let { animateScrollToItem(it.index) }
    return found != null
}
