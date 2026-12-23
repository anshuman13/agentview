package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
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

// A closed app with push registered at the Mac in use still gets its notifications, so nothing is paused then.
fun watching(foreground: Boolean, allowed: Boolean, pushed: Boolean) = !foreground && allowed && !pushed

// Steps the notice on every change of the link, foreground or notification setting, and once more two minutes into a
// background outage: by delay while the process runs, by PausedAlarm when Doze or the freezer holds it. While the
// stream is up in the background each tick re-arms the long check, so the alarm is always pending while watching.
internal fun Hub.watchPaused() {
    val notice = PausedNotice()
    PausedAlarm.hubs.incrementAndGet()
    addCloseable { PausedAlarm.hubs.decrementAndGet() }
    val pushed = combine(push.state, origin) { state, mac -> state.registeredAt(mac) }
    val link = combine(_connected, foregroundNow, notifyOn, granted, pushed) { up, fore, on, ok, push ->
        up to watching(fore, on && ok, push)
    }.stateIn(viewModelScope, SharingStarted.Eagerly, false to false)
    viewModelScope.launch(Dispatchers.Default) {
        link.collectLatest { (up, watching) ->
            apply(notice.step(watching, up, System.currentTimeMillis()))
            arm(watching, up)
            if (watching && !up) {
                delay(PAUSED_AFTER_MS)
                apply(notice.step(watching, up, System.currentTimeMillis()))
            }
        }
    }
    viewModelScope.launch(Dispatchers.Default) {
        PausedAlarm.ticks.collect {
            val (up, watching) = link.value
            apply(notice.step(watching, up, System.currentTimeMillis()))
            if (watching && up) arm(watching, up)
        }
    }
}

private fun Hub.apply(op: PausedOp) {
    if (op != PausedOp.NONE) notifier.paused(op == PausedOp.POST)
}

private fun Hub.arm(watching: Boolean, up: Boolean) {
    val after = alarmAfter(watching, up)
    if (after == null) PausedAlarm.cancel(app) else PausedAlarm.arm(app, after)
}
