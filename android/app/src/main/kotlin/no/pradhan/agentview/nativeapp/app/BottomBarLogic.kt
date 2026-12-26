package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.codex.overview.TODAY_ROUTE
import no.pradhan.agentview.nativeapp.codex.tasks.OLD_ROUTE

const val AGENT_ROUTE = "agent"
const val SPEC_ROUTE = "spec"
const val DESIGN_ROUTE = "design"

// A task of the Board by its key, or the one that is being written.
const val CARD_ROUTE = "card:"
const val NEW_CARD = CARD_ROUTE + "new"

// A project by its name.
const val PROJECT_ROUTE = "project:"

// A chat and the pages over it.
private val CHAT_ROUTES = setOf(CHAT_ROUTE, AGENT_ROUTE, SPEC_ROUTE, DESIGN_ROUTE)

fun overChat(route: String) = route in CHAT_ROUTES

// `hidden` is a page that covers the bar itself, such as Go through. A chat with the pages over it, a task or a
// project of the Board, and the pages of today and of old tasks, whose buttons stand at the bottom, have no bar.
fun barShown(route: String, hidden: Boolean) =
    !hidden && !overChat(route) && route != OLD_ROUTE && !route.startsWith(TODAY_ROUTE) &&
        !route.startsWith(CARD_ROUTE) && !route.startsWith(PROJECT_ROUTE)
