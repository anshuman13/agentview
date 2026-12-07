package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

const val PAUSED_AFTER_MS = 120_000L

enum class PausedOp { NONE, POST, CANCEL }

// AND-11: in the background the event stream is the only source of notifications, so once it has been down for
// two minutes one quiet notice says they are paused. A reconnect or the app coming back cancels it; a new drop
// counts again.
class PausedNotice {
    private var downSince: Long? = null
    private var shown = false

    @Synchronized fun step(watching: Boolean, up: Boolean, now: Long): PausedOp {
        val down = watching && !up
        val since = if (down) downSince ?: now else null
        downSince = since
        val op = when {
            !down && shown -> PausedOp.CANCEL
            since != null && !shown && now - since >= PAUSED_AFTER_MS -> PausedOp.POST
            else -> PausedOp.NONE
        }
        if (op != PausedOp.NONE) shown = op == PausedOp.POST
        return op
    }
}

// Steps the notice on every change of the link, foreground or notification setting, and once more two minutes into a
// background outage.
internal fun Hub.watchPaused() {
    val notice = PausedNotice()
    viewModelScope.launch(Dispatchers.Default) {
        combine(_connected, foregroundNow, notifyOn, granted) { up, fore, on, ok -> up to (!fore && on && ok) }
            .collectLatest { (up, watching) ->
                apply(notice.step(watching, up, System.currentTimeMillis()))
                if (watching && !up) {
                    delay(PAUSED_AFTER_MS)
                    apply(notice.step(watching, up, System.currentTimeMillis()))
                }
            }
    }
}

private fun Hub.apply(op: PausedOp) {
    if (op != PausedOp.NONE) notifier.paused(op == PausedOp.POST)
}
