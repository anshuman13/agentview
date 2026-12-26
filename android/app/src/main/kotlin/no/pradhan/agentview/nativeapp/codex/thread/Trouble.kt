package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS

// How long it is said that something is back.
private const val BACK_MS = 10 * MINUTE_MS

// What was in the way a moment ago and is over, so the thread says once that it is back. The desktop has the same in
// hub/home/trouble.rs.
class Trouble {
    private var offline = false
    private var full: Int? = null
    private var calendar = false
    private var said by mutableStateOf<Pair<String, Long>?>(null)

    fun back(now: Long): String? = said?.takeIf { now - it.second < BACK_MS }?.first

    // full is how many accounts are at their limit, null while one has room.
    fun see(offline: Boolean, full: Int?, calendar: Boolean, mac: String, now: Long) {
        // Without a connection the rest is not known.
        if (offline) {
            this.offline = true
            return
        }
        val line = when {
            this.calendar && !calendar -> "The calendar is back. Nothing was missed."
            this.full != null && full == null -> {
                val who = if (this.full == 1) "Your account is" else "The accounts are"
                "$who free again. What waited runs now."
            }
            this.offline -> "$mac is back."
            else -> null
        }
        if (line != null) said = line to now
        this.offline = false
        this.full = full
        this.calendar = calendar
    }
}
