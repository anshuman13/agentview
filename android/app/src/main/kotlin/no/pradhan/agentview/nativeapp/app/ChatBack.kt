package no.pradhan.agentview.nativeapp.app

// How a chat came on screen.
enum class ChatWay {
    // From a page of the app: Sessions, the thread, Go through.
    Page,

    // From outside the app: a notification, a widget or a shortcut.
    Outside,

    // From a chat: the running line, a build's card, a new chat.
    Chat,

    // A step aside or up, which Back does not undo: the swipe on the title, the chat a build stands over.
    Step
}

sealed interface BackTo {
    data class Chat(val id: String) : BackTo

    // The page under the chat.
    data object Page : BackTo
    data object Sessions : BackTo
}

// Where the shown chat was opened from. Kept in memory only, so an app that starts again on a chat goes to Sessions.
data class ChatFrom(
    // The chat it is about, null when none was opened yet.
    val at: String? = null,
    // A page of the app is under the chat.
    val page: Boolean = false,
    // The chats Back goes through first, the last one next.
    val chats: List<String> = emptyList()
)

// `before` is the chat this one was opened from.
fun ChatFrom.opened(way: ChatWay, id: String?, before: String? = at): ChatFrom = when (way) {
    ChatWay.Page -> ChatFrom(id, page = true)
    ChatWay.Outside -> ChatFrom(id)
    ChatWay.Step -> copy(at = id, chats = chats.takeWhile { it != id })
    ChatWay.Chat -> when {
        id == before -> copy(at = id)
        id in chats -> copy(at = id, chats = chats.takeWhile { it != id })
        else -> copy(at = id, chats = chats + listOfNotNull(before))
    }
}

// A chat that is closed by now is passed over.
fun ChatFrom.back(open: Set<String>): BackTo =
    chats.lastOrNull { it in open }?.let { BackTo.Chat(it) } ?: if (page) BackTo.Page else BackTo.Sessions
