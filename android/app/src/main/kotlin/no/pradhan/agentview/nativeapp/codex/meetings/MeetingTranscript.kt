package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import androidx.compose.foundation.layout.Row as LRow

// The transcript of a meeting that is over, with its own search.

// The last transcript's marked lines, so recompositions and other folds do not scan it again; only a new text or query
// does.
private var cache: Triple<String, String, MarkedTranscript>? = null

internal fun markedTranscript(text: String, query: String): MarkedTranscript {
    cache?.let { (t, q, marked) -> if (t === text && q == query) return marked }
    val words = queryWords(query)
    val lines = text.lines().filter { it.isNotBlank() }.map { markSegments(it, words) }
    val marked = MarkedTranscript(lines, lines.runningFold(0) { n, line -> n + line.count { it.hit } })
    cache = Triple(text, query, marked)
    return marked
}

// Only the Ask field follows the transcript, so a line is counted from the end of the list: jump(1) is the last line,
// in front of the closing space (meetingBelow adds one when the Ask field shows).
internal fun LazyListScope.meetingTranscript(v: MeetingView, jump: (Int) -> Unit) {
    val folds = v.folds
    val open = folds.isOpen(TRANSCRIPT)
    item(key = TRANSCRIPT) {
        SectionHeader("Transcript", open = open, onToggle = { folds.toggle(TRANSCRIPT) })
    }
    if (!open) return
    val text = v.transcript.text?.getOrNull().orEmpty()
    if (text.isEmpty()) {
        item(key = "no-transcript") { NoTranscript(v.transcript) }
        return
    }
    val marked = markedTranscript(text, folds.query)
    item(key = "find-in-transcript") {
        TranscriptSearch(folds, marked.count) { dir ->
            folds.match = stepMatch(folds.match, dir, marked.count)
            jump(marked.fromEnd(folds.match))
        }
    }
    itemsIndexed(marked.lines) { i, line -> TranscriptLine(line, folds.match - marked.starts[i]) }
}

@Composable
private fun NoTranscript(t: Transcript) {
    val text = t.text
    when {
        text == null -> Loading("Loading the transcript…")
        text.isFailure -> FailedState(
            "Could not load the transcript",
            t.reload,
            details = text.exceptionOrNull()?.message,
            small = true
        )
        else -> EmptyState("No transcript kept for this meeting")
    }
}

@Composable
private fun TranscriptSearch(folds: MeetingFolds, count: Int, onStep: (Int) -> Unit) = Column {
    SearchField(
        folds.query,
        {
            folds.query = it
            folds.match = -1
        },
        "Search transcript"
    )
    if (folds.query.isNotBlank()) {
        LRow(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(matchLabel(count), Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
            IconBtn("arrow-up", "Previous match", { onStep(-1) }, enabled = count > 0)
            IconBtn("arrow-down", "Next match", { onStep(1) }, enabled = count > 0)
        }
    }
}

// current is which match of this line the search is at, another number when it is in another line.
@Composable
private fun TranscriptLine(line: List<Segment>, current: Int) {
    val soft = SpanStyle(background = av.accentSoft)
    val strong = SpanStyle(background = av.primaryContainer, color = av.onPrimaryContainer)
    var hit = 0
    val shown = buildAnnotatedString {
        for (s in line) {
            if (s.hit) withStyle(if (hit++ == current) strong else soft) { append(s.text) } else append(s.text)
        }
    }
    Text(
        shown,
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        style = Type.subheadline,
        color = av.fgMuted
    )
}
