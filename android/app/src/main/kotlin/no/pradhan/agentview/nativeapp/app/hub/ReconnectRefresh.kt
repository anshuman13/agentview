package no.pradhan.agentview.nativeapp.app.hub

const val RECONNECT_REFRESH_MS = 30_000L

// A flapping link reconnects every 1 to 15 s, so settings, the workspace and the MCP groups are refetched on a
// reconnect only when the last refetch was 30 s ago or more. The first connect, a forced one (Retry) and the first
// connect to another server always refetch; the outbox flushes on every connect.
class ReconnectRefresh(private val now: () -> Long = System::currentTimeMillis) {
    private var lastAt: Long? = null
    private var lastServer = ""
    private var forced = false

    @Synchronized fun force() { forced = true }

    fun onConnected(refresh: () -> Unit, flush: () -> Unit, server: String = "") {
        if (due(server)) refresh()
        flush()
    }

    @Synchronized private fun due(server: String): Boolean {
        val t = now()
        val recent = lastAt?.let { t - it < RECONNECT_REFRESH_MS } ?: false
        if (!forced && server == lastServer && recent) return false
        forced = false
        lastServer = server
        lastAt = t
        return true
    }
}
