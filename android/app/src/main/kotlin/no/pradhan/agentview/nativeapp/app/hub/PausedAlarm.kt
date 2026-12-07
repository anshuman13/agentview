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

// AND-11: a coroutine delay does not run while Doze or the app freezer holds the cached process, so the second step
// of the paused notice is an inexact alarm that may fire in idle. It wakes the process; the Hub then steps the rule.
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

    fun arm(context: Context) {
        val alarms = context.getSystemService(AlarmManager::class.java) ?: return
        val at = SystemClock.elapsedRealtime() + PAUSED_AFTER_MS
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, intent(context))
    }

    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java)?.cancel(intent(context))
    }
}

enum class AlarmOp { TICK, POST }

// A live Hub steps the rule. Without one the alarm started a fresh process after Android killed the old one: it was
// armed because the stream was down in the background, and nothing reopens it now, so the notice is due.
fun alarmOp(hubAlive: Boolean) = if (hubAlive) AlarmOp.TICK else AlarmOp.POST

class PausedAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (alarmOp(PausedAlarm.hubs.get() > 0)) {
            AlarmOp.TICK -> PausedAlarm.ticks.tryEmit(Unit)
            AlarmOp.POST -> Notifier(context.applicationContext as Application).paused(true)
        }
    }
}
