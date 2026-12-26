package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.codex.overview.TODAY_ROUTE
import no.pradhan.agentview.nativeapp.codex.tasks.OLD_ROUTE

const val SPEC_ROUTE = "spec"
const val DESIGN_ROUTE = "design"

// The messages of a chat that the agent has not read.
const val WAITING_ROUTE = "waiting"

// All work of a chat, and the page of one piece of it: an agent, a command or an earlier part of the chat.
const val WORK_ROUTE = "work"
const val PIECE_ROUTE = "piece"

// The changes of a turn of a chat, one at a time.
const val CHANGES_ROUTE = "changes"

// What a review found, one at a time.
const val FINDINGS_ROUTE = "findings"

// A saved chat while it opens. The chat takes its place.
const val SAVED_ROUTE = "saved"

// A task of the Board by its key, or the one that is being written.
const val CARD_ROUTE = "card:"
const val NEW_CARD = CARD_ROUTE + "new"

// A project by its name.
const val PROJECT_ROUTE = "project:"

// A chat and the pages over it.
private val CHAT_ROUTES =
    setOf(
        CHAT_ROUTE,
        NEW_ROUTE,
        WORK_ROUTE,
        PIECE_ROUTE,
        CHANGES_ROUTE,
        FINDINGS_ROUTE,
        SAVED_ROUTE,
        SPEC_ROUTE,
        DESIGN_ROUTE,
        WAITING_ROUTE
    )

fun overChat(route: String) = route in CHAT_ROUTES

// `hidden` is a page that covers the bar itself, such as Go through. A chat with the pages over it, a task or a
// project of the Board, and the pages of today and of old tasks, whose buttons stand at the bottom, have no bar.
fun barShown(route: String, hidden: Boolean) =
    !hidden && !overChat(route) && route != OLD_ROUTE && !route.startsWith(TODAY_ROUTE) &&
        !route.startsWith(CARD_ROUTE) && !route.startsWith(PROJECT_ROUTE)
