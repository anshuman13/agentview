package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.PageText
import no.pradhan.agentview.nativeapp.app.openPageResult
import no.pradhan.agentview.nativeapp.app.pageBefore
import no.pradhan.agentview.nativeapp.app.pageLabel
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.codex.CodexShown
import no.pradhan.agentview.nativeapp.codex.codexPageOf
import no.pradhan.agentview.nativeapp.codex.codexPageText
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.attempt

// Tells the chat on the screen which page was open before it. Without an answer the server says so itself after 5
// seconds. On the main thread, where the pages keep what they show.
internal fun Hub.tellOpenPage(m: ServerMessage.LookAtPage) {
    if (readOnly) return
    viewModelScope.launch {
        val s = store.state.value
        val shown = s.shownId.takeIf { foreground && shell.chatShows.value && s.settled }
        val result = openPageResult(m, shown, ::openPage) ?: return@launch
        withContext(Dispatchers.IO) { attempt { api.send("", result) } }
    }
}

private fun Hub.openPage(): PageText {
    val place = pageBefore(history.value) ?: return pageText("the chat alone") {
        line("No other page was open before the chat.")
    }
    val page = codexPageOf(place)
    return shell.pages.of(place)
        ?: page?.let { codexText(CodexShown(it.first, it.second)) }
        ?: pageText(pageLabel(place)) { line("What was open on it is not known any more.") }
}

internal fun Hub.codexText(shown: CodexShown) =
    codexPageText(codex.state.value, shown, codexFilter.value.takeIf { it != "all" }, board, System.currentTimeMillis())
