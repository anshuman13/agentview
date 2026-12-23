package no.pradhan.agentview.nativeapp.app

import kotlinx.coroutines.flow.MutableStateFlow
import no.pradhan.agentview.nativeapp.codex.PageAsk
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingShow
import no.pradhan.agentview.nativeapp.ui.SnackFloor

// A build's spec and the build's chat.
data class SpecLink(val path: String, val chat: String)

// Screen flags the shell and the screens share: the bottom bar's visibility and the sheets the shell opens.
class ShellState {
    // The page shows the open chat's transcript (showsChat).
    val chatShows = MutableStateFlow(false)

    // A page covers the tab bar, as Go through does.
    val navHidden = MutableStateFlow(false)

    // The transcript is scrolled down, so the bars around it make room.
    val reading = MutableStateFlow(false)

    // Where Back goes from the shown chat (ChatBack.kt).
    val chatFrom = MutableStateFlow(ChatFrom())
    val addTask = MutableStateFlow(false)

    // The tab to show its own page, not what is open over it; taken by its screen.
    val tabTop = MutableStateFlow<Tab?>(null)

    // The key of the group the Tasks tab scrolls to, taken by the page.
    val tasksAt = MutableStateFlow<String?>(null)

    // What the Meetings filter shows; the app starts on Coming up.
    val meetingView = MutableStateFlow(MeetingShow.Coming)

    // Opens the menu, taken by it (app/menu).
    val menu = MutableStateFlow(false)

    // The Mac has been out of reach long enough to say so.
    val offline = MutableStateFlow(false)

    // The Status sheet, opened from Home's fault line and Tools.
    val status = MutableStateFlow(false)
    val snackFloor = SnackFloor()
    val codexRoute = MutableStateFlow<String?>(null)

    // The memory to show on the Memory page, by id, taken by the page.
    val memory = MutableStateFlow<String?>(null)

    // The sheet the Mordin tab's header asked its page for.
    val pageAsk = MutableStateFlow<PageAsk?>(null)

    // The Settings group to open, taken by the page.
    val settingsGroup = MutableStateFlow<String?>(null)

    // A build's spec to open, taken by the shell.
    val spec = MutableStateFlow<SpecLink?>(null)

    // The chat of the build whose design to open, taken by the shell.
    val design = MutableStateFlow<String?>(null)

    // The session of the chat the shown side chat was copied from.
    val mainOf = MutableStateFlow<String?>(null)

    fun chatOpened(way: ChatWay, id: String?, before: String? = chatFrom.value.at) {
        chatFrom.value = chatFrom.value.opened(way, id, before)
    }
}
