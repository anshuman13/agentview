package no.pradhan.agentview.nativeapp.app.hub

import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableSharedFlow
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.keptOf
import no.pradhan.agentview.nativeapp.app.push.pushOf
import no.pradhan.agentview.nativeapp.app.push.savedOrigin
import java.util.concurrent.atomic.AtomicInteger

// AND-11: a coroutine delay does not run while Doze or the app freezer holds the cached process, so the checks of the
// paused notice are an inexact alarm that may fire in idle. It wakes the process; the Hub then steps the rule.
object PausedAlarm {
    val ticks = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    // Hubs watching the stream in this process; zero when the alarm restarted a process Android had killed.
    val hubs = AtomicInteger()

    private fun intent(context: Context) = PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, PausedAlarmReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    fun arm(context: Context, afterMs: Long) {
        val alarms = context.getSystemService(AlarmManager::class.java) ?: return
        val at = SystemClock.elapsedRealtime() + afterMs
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, intent(context))
    }

    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java)?.cancel(intent(context))
    }
}

const val CHECK_AFTER_MS = 15 * 60_000L

// While watching in the background the alarm stays armed: a long check while the stream is up, so a killed process
// still gets a receiver run and a frozen one thaws to notice a dead socket, and the 2 minute step while it is down.
// Null cancels it.
fun alarmAfter(watching: Boolean, up: Boolean): Long? = when {
    !watching -> null
    up -> CHECK_AFTER_MS
    else -> PAUSED_AFTER_MS
}

fun rearmAfter(notifyOn: Boolean, granted: Boolean, pushed: Boolean): Long? =
    if (watching(foreground = false, notifyOn && granted, pushed)) PAUSED_AFTER_MS else null

enum class AlarmOp { TICK, POST, NONE }

// A live Hub steps the rule. Without one the alarm started a fresh process after Android killed the old one: it was
// armed because the app was watching in the background, and nothing reopens the stream now, so the notice is due,
// unless push was registered since.
fun alarmOp(hubAlive: Boolean, pushed: Boolean) = when {
    hubAlive -> AlarmOp.TICK
    pushed -> AlarmOp.NONE
    else -> AlarmOp.POST
}

private fun pushed(context: Context) = pushOf(context).state.value.registeredAt(savedOrigin(context))

class PausedAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (alarmOp(PausedAlarm.hubs.get() > 0, pushed(context))) {
            AlarmOp.TICK -> PausedAlarm.ticks.tryEmit(Unit)
            AlarmOp.POST -> Notifier(context.applicationContext as Application).paused(true)
            AlarmOp.NONE -> Unit
        }
    }
}

// BOOT_COMPLETED and MY_PACKAGE_REPLACED: the alarm is gone after a reboot and the process after an update.
class PausedRearmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as Application
        keptOf(app).arm()
        val notifier = Notifier(app)
        rearmAfter(notifier.kindsOn().isNotEmpty(), notifier.granted(), pushed(app))?.let { PausedAlarm.arm(app, it) }
    }
}
