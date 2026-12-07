package no.pradhan.agentview.nativeapp.app.hub

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableSharedFlow

// AND-11: a coroutine delay does not run while Doze or the app freezer holds the cached process, so the second step
// of the paused notice is an inexact alarm that may fire in idle. It wakes the process; the Hub then steps the rule.
object PausedAlarm {
    val ticks = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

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

class PausedAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        PausedAlarm.ticks.tryEmit(Unit)
    }
}
