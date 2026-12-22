package no.pradhan.agentview.nativeapp.app

const val SPEC_ROUTE = "spec"
const val DESIGN_ROUTE = "design"

private val AGENT_ROUTES = listOf("agent/", SPEC_ROUTE, DESIGN_ROUTE)

// The pages over a chat.
fun isAgent(route: String?) = route != null && AGENT_ROUTES.any { route.startsWith(it) }

// `hidden` is a page that covers the bar itself, such as Go through. A chat and the pages over it have no bar.
fun barShown(route: String?, hidden: Boolean) = !hidden && route != CHAT_ROUTE && !isAgent(route)
