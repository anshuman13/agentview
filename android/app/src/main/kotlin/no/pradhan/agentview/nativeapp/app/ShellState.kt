package no.pradhan.agentview.nativeapp.app

import kotlinx.coroutines.flow.MutableStateFlow
import no.pradhan.agentview.nativeapp.app.address.AddressAsk
import no.pradhan.agentview.nativeapp.chat.chats.ChatTrail
import no.pradhan.agentview.nativeapp.codex.PageAsk
import no.pradhan.agentview.nativeapp.codex.meetings.Heard
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingShow
import no.pradhan.agentview.nativeapp.ui.SnackFloor
import no.pradhan.agentview.nativeapp.ui.ToastState

// A build's spec and the build's chat.
data class SpecLink(val path: String, val chat: String)

// Screen flags the shell and the screens share: the bottom bar's visibility and the sheets the shell opens.
class ShellState {
    // The page shows the open chat's transcript (showsChat).
    val chatShows = MutableStateFlow(false)

    // Another app wants the phone to use this address (app/address).
    val address = MutableStateFlow<AddressAsk?>(null)

    // A page is open without the tab bar (NoTabBar).
    val navHidden = MutableStateFlow(false)

    // What the pages of the history show, for a chat that asks.
    val pages = OpenPages()

    // The transcript is scrolled down, so the bars around it make room.
    val reading = MutableStateFlow(false)

    // The chats the swipes on the title went through.
    var trail = ChatTrail()
    val addTask = MutableStateFlow(false)

    // The notification of the morning opens its brief, taken by the thread.
    val openBrief = MutableStateFlow(false)

    // The task a link opens, taken by Tasks.
    val openTask = MutableStateFlow<String?>(null)

    // What the last search of All meetings found in the transcripts.
    val heard = MutableStateFlow<Heard?>(null)

    // What the Meetings menu picked; the app starts on Coming up.
    val meetingView = MutableStateFlow(MeetingShow.Coming)

    // Opens the menu, taken by it (app/menu).
    val menu = MutableStateFlow(false)

    // The Mac has been out of reach long enough to say so.
    val offline = MutableStateFlow(false)

    // A card with an answer that did not arrive has Retry, so the offline row leaves it out.
    val cardRetries = MutableStateFlow(false)

    // The page says it itself, with Retry (Memory).
    val pageSaysOffline = MutableStateFlow(false)

    // The Status sheet, opened from the thread's fault line and Tools.
    val status = MutableStateFlow(false)
    val snackFloor = SnackFloor()

    // The note at the bottom, which a page over the whole window shows too, as it covers the one of the shell.
    val snack = ToastState()

    // The sheet the Mordin tab's header asked its page for.
    val pageAsk = MutableStateFlow<PageAsk?>(null)

    // A build's spec to open, taken by the shell.
    val spec = MutableStateFlow<SpecLink?>(null)

    // The session of the chat the shown side chat was copied from.
    val mainOf = MutableStateFlow<String?>(null)
}
