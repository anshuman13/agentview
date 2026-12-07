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

// A reboot clears every alarm and nothing reopens the stream afterwards, and an update kills the process: when the
// notices are on, arm the 2 minute step so the alarm posts the paused notice. Null leaves it unarmed.
fun rearmAfter(notifyOn: Boolean, granted: Boolean): Long? = if (notifyOn && granted) PAUSED_AFTER_MS else null

enum class AlarmOp { TICK, POST }

// A live Hub steps the rule. Without one the alarm started a fresh process after Android killed the old one: it was
// armed because the app was watching in the background, and nothing reopens the stream now, so the notice is due.
fun alarmOp(hubAlive: Boolean) = if (hubAlive) AlarmOp.TICK else AlarmOp.POST

class PausedAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (alarmOp(PausedAlarm.hubs.get() > 0)) {
            AlarmOp.TICK -> PausedAlarm.ticks.tryEmit(Unit)
            AlarmOp.POST -> Notifier(context.applicationContext as Application).paused(true)
        }
    }
}

// BOOT_COMPLETED and MY_PACKAGE_REPLACED: the alarm is gone after a reboot and the process after an update.
class PausedRearmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as Application
        val on = app.getSharedPreferences("agentview", 0).getBoolean("notify", true)
        rearmAfter(on, Notifier(app).granted())?.let { PausedAlarm.arm(app, it) }
    }
}
