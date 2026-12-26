package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.usedMac
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.wiki.Change
import no.pradhan.agentview.nativeapp.codex.wiki.neverStore
import no.pradhan.agentview.nativeapp.codex.wiki.restatedClaim
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private const val ASK_WORDS = "What should chats remember?"
private const val ASK_PERSONAL = "What should personal chats remember?"
private const val FIELD_LINES = 4

// The field for a memory's words. What is typed stays until it is saved, also while the Mac does not answer.
internal class Words(private val v: MemoryView, private val state: WordsState) {
    private val about = v.page.about.mapNotNull(v::find)
        .filter { it.str("state") in listOf(null, "live", "proposed") }
    private val gone = about.size < v.page.about.size

    // The field starts with what the memory says now.
    val text = v.page.words ?: about.firstOrNull()?.str("text").orEmpty()
    private val said = text.trim().split(Regex("\\s+")).joinToString(" ")
    private val same = v.page.place == MemoryPlace.Edit && said == about.firstOrNull()?.str("text")
    val blank get() = said.isEmpty()
    val away get() = state.away
    val why get() = state.why

    // The memory that a new one takes the place of.
    val restated = if (v.page.about.isEmpty()) restatedClaim(said, v.st.facts, v.profile) else null
    val waits = about.singleOrNull()?.takeIf { it.str("state") == "proposed" }

    fun type(to: String) {
        v.page.type(to)
        // It was about the words before.
        state.why = null
    }

    private fun changes(now: Long): List<Change> = when {
        gone -> emptyList()
        about.size == 2 -> written(said, about[0].profile, about, now)
        waits != null -> approvedAs(waits, said, v.st.facts, now)
        about.isNotEmpty() -> listOf(corrected(about[0], said, now))
        else -> written(said, v.profile, listOfNotNull(restated), now)
    }

    // `answers`: the Mac answered just now.
    fun save(answers: Boolean) {
        if (blank) return
        val changes = changes(System.currentTimeMillis())
        state.why = neverStore(said)?.let { "Not saved. It contains $it." }
            ?: "Not saved. This memory is gone. Your words stay here.".takeIf { changes.isEmpty() }
        state.away = state.why == null && !answers
        if (state.why != null || state.away) return
        if (v.page.place == MemoryPlace.Edit || v.page.place == MemoryPlace.New) toList(changes) else toAsk(changes)
    }

    private fun toList(changes: List<Change>) {
        // Saved as they were, there is nothing to take back.
        if (same) v.hub.notify("Saved") else if (!v.ops.run(changes, SAVED_NEW)) return
        v.page.drop()
        v.page.done()
    }

    private fun toAsk(changes: List<Change>) {
        val note = if (v.page.about.isEmpty()) SAVED_NEW else "Saved"
        if (v.ops.run(changes, note, waits?.key)) v.page.leave()
    }
}

// Why the words were not saved.
internal class WordsState {
    var away by mutableStateOf(false)
    var why by mutableStateOf<String?>(null)
}

@Composable
internal fun rememberWords(v: MemoryView): Words {
    val state = remember(v.page.field) { WordsState() }
    return Words(v, state)
}

@Composable
internal fun ColumnScope.WordsPage(v: MemoryView) {
    val words = rememberWords(v)
    val place = v.page.place
    PageHeader("", v.page::leave)
    Column(
        Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad)
            .padding(top = Tokens.sp4, bottom = Tokens.sp16)
    ) {
        Muted(
            when (place) {
                MemoryPlace.Words, MemoryPlace.Edit -> "Change the words"
                MemoryPlace.Again -> "Write it again"
                else -> if (v.profile == PERSONAL && v.page.fromList) ASK_PERSONAL else ASK_WORDS
            }
        )
        WordsField(words, focus = true)
        WordsAbout(v, words)
    }
    WordsButton(v, words)
}

// What the words are about: where they came from, why you are asked and what they take the place of.
@Composable
private fun WordsAbout(v: MemoryView, words: Words) {
    val ask = v.ask
    val about = v.page.about.mapNotNull(v::find)
    val one = about.singleOrNull()
    if (v.page.place == MemoryPlace.Edit) return one?.let { FromBlock(v, it) } ?: Unit
    val old: List<Row> = when {
        words.waits != null -> listOfNotNull((ask as? MemoryAsk.Suggested)?.takeIf { it.fact.key == one?.key }?.old)
        else -> about
    }
    if (words.waits != null) FromBlock(v, words.waits)
    if (ask is MemoryAsk.Old && ask.fact.key == one?.key) About("Why you are asked", ask.why)
    if (old.isEmpty()) return
    val words = old.joinToString("\n") { it.str("text").orEmpty() }
    About(if (old.size == 2) "In place of both" else "In place of", words)
}

@Composable
internal fun ColumnScope.WordsField(words: Words, focus: Boolean = false) {
    val asks = remember { FocusRequester() }
    if (focus) LaunchedEffect(Unit) { asks.requestFocus() }
    TextField(
        words.text,
        words::type,
        Modifier.focusRequester(asks).padding(bottom = Tokens.sp10),
        placeholder = ASK_WORDS,
        minLines = FIELD_LINES
    )
    words.restated?.let { About("In place of", it.str("text")) }
}

// Save, and over it why the words are not saved yet.
@Composable
internal fun WordsButton(v: MemoryView, words: Words) {
    val scope = rememberCoroutineScope()
    var asks by remember { mutableStateOf(false) }
    val latest by rememberUpdatedState(words)
    val mac = usedMac(v.hub)
    // The Mac is asked first, as the page would say that chats know the words before it has them.
    val save = { retry: Boolean ->
        asks = true
        scope.launch {
            val store = v.hub.codex
            val answers = (retry || store.state.value.reached) && store.answers()
            asks = false
            latest.save(answers)
        }
        Unit
    }
    if (words.away) SaysOffline(v.hub)
    BottomButtons(v.hub) {
        val why = words.why ?: "Not saved. $mac does not answer. Your words stay here.".takeIf { words.away }
        why?.let { NotSaved(it) }
        if (words.away) {
            Button("Retry", { save(true) }, variant = ButtonVariant.Filled, enabled = !asks, fill = true)
        } else {
            val label = if (words.waits != null) "Save and approve" else "Save"
            val on = !words.blank && !asks
            Button(label, { save(false) }, variant = ButtonVariant.Filled, enabled = on, fill = true)
        }
    }
}

@Composable
private fun NotSaved(text: String) = Text(
    text,
    Modifier.fillMaxWidth().background(av.sunken, RoundedCornerShape(Tokens.radiusLg))
        .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
    style = Type.body,
    color = av.fg
)
