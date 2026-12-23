package no.pradhan.agentview.nativeapp.app

const val AGENT_ROUTE = "agent"
const val SPEC_ROUTE = "spec"
const val DESIGN_ROUTE = "design"

// A chat and the pages over it.
private val CHAT_ROUTES = setOf(CHAT_ROUTE, AGENT_ROUTE, SPEC_ROUTE, DESIGN_ROUTE)

fun overChat(route: String) = route in CHAT_ROUTES

// `hidden` is a page that covers the bar itself, such as Go through. A chat and the pages over it have no bar.
fun barShown(route: String, hidden: Boolean) = !hidden && !overChat(route)
