package no.pradhan.agentview.nativeapp.app

const val AGENT_ROUTE = "agent"
const val SPEC_ROUTE = "spec"
const val DESIGN_ROUTE = "design"

// The messages of a chat that the agent has not read.
const val WAITING_ROUTE = "waiting"

// A task of the Board by its key, or the one that is being written.
const val CARD_ROUTE = "card:"
const val NEW_CARD = CARD_ROUTE + "new"

// A project by its name.
const val PROJECT_ROUTE = "project:"

// A chat and the pages over it.
private val CHAT_ROUTES = setOf(CHAT_ROUTE, NEW_ROUTE, AGENT_ROUTE, SPEC_ROUTE, DESIGN_ROUTE, WAITING_ROUTE)

fun overChat(route: String) = route in CHAT_ROUTES

// `hidden` is a page that covers the bar itself, such as Go through. A chat with the pages over it and
// a task or a project of the Board have no bar.
fun barShown(route: String, hidden: Boolean) =
    !hidden && !overChat(route) && !route.startsWith(CARD_ROUTE) && !route.startsWith(PROJECT_ROUTE)
