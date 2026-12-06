package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.RestartWait

// web app/shell/statusbar/restartBanner.ts restartText: the chats a pending restart waits on, or the busy count from an
// older server.
fun restartText(waitingOn: List<RestartWait>?, busy: Int): String {
    if (waitingOn == null) {
        val who = if (busy > 1) "$busy chats finish" else "the agent finishes"
        return "Restarting AgentView when $who"
    }
    if (waitingOn.isEmpty()) return "Restarting AgentView"
    val n = waitingOn.size
    return "Restart waits for $n chat${if (n > 1) "s" else ""}: ${waitingOn.joinToString(
        ", "
    ) { "${it.title} (${it.why})" }}"
}

fun busyChats(live: List<LiveChat>): Int = live.count { it.running || it.agentList.isNotEmpty() }
