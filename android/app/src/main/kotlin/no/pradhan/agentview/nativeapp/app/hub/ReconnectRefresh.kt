package no.pradhan.agentview.nativeapp.app.hub

const val RECONNECT_REFRESH_MS = 30_000L

// A flapping link reconnects every 1 to 15 s, so settings, the workspace and the MCP groups are refetched on a
// reconnect only when the last refetch was 30 s ago or more. The first connect and a forced one (Retry, a new server)
// always refetch; the outbox flushes on every connect.
class ReconnectRefresh(private val now: () -> Long = System::currentTimeMillis) {
    private var lastAt: Long? = null
    private var forced = false

    @Synchronized fun force() { forced = true }

    fun onConnected(refresh: () -> Unit, flush: () -> Unit) {
        if (due()) refresh()
        flush()
    }

    @Synchronized private fun due(): Boolean {
        val t = now()
        val last = lastAt
        if (!forced && last != null && t - last < RECONNECT_REFRESH_MS) return false
        forced = false
        lastAt = t
        return true
    }
}
