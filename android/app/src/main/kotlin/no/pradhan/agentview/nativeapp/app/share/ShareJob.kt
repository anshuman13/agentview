package no.pradhan.agentview.nativeapp.app.share

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.push.savedOrigin
import no.pradhan.agentview.nativeapp.chat.composer.attachMark
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.KeptFile
import no.pradhan.agentview.nativeapp.net.Outbox
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.net.Queued
import no.pradhan.agentview.nativeapp.net.SendFailure
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.sendFailure
import java.io.File

private const val JOB_ID = 7101
private const val RETRY_MS = 5 * 60_000L
private const val BAD_REQUEST = 400

// The server clears its folder of uploads after seven days.
private const val SAVED_MS = 6 * 86_400_000L

private var current: Pair<Context, Outbox>? = null

// One per process, so the app and the job do not send a message twice.
@Synchronized fun outboxOf(context: Context): Outbox {
    val app = context.applicationContext
    current?.let { (of, box) -> if (of === app) return box }
    val prefs = app.getSharedPreferences("agentview", Context.MODE_PRIVATE)
    return Outbox(PrefsKeyValue(prefs), savedOrigin(app)).also { current = app to it }
}

// Where the Mac has it. A file that arrived before a later step failed is not sent again.
private suspend fun Outbox.upload(q: Queued, f: KeptFile, api: Api): String {
    val now = System.currentTimeMillis()
    if (f.saved.isNotEmpty() && now - f.savedAt < SAVED_MS) return f.saved
    val file = File(f.path)
    if (!file.canRead()) throw ApiError("${f.name} cannot be read", BAD_REQUEST)
    return api.paste(f.name, f.mime, file).also { path ->
        change(q.id) { m -> m.copy(files = m.files.map { if (it == f) it.copy(saved = path, savedAt = now) else it }) }
    }
}

// Sends the words with all their files, or nothing. Null when it arrived, or was taken back meanwhile.
internal suspend fun Outbox.deliver(q: Queued, api: Api): SendFailure? = attempt {
    val marks = q.files.map { attachMark(it.mime, upload(q, it, api)) }
    if (has(q.id)) {
        val text = (listOf(q.text) + marks).filter { it.isNotEmpty() }.joinToString("\n")
        api.send(q.chat, promptCmd(text, false, q.id, q.voice))
        // Taken back too late to stop it: the page that is open again keeps its files.
        if (has(q.id)) forget(q.files.map { it.path })
    }
}.fold({ null }) { sendFailure(it as? Exception ?: throw it) }

// Sends what waits with a share, and what was written before it. One the Mac refuses stays for the app to show.
internal suspend fun Outbox.sendShares(): Boolean {
    if (AppState.readOnly) return true
    items.value.filter { it.shared }.map { it.mac }.distinct().forEach { mac ->
        flush({ mac }) { deliver(it, Api({ mac }))?.copy(refused = false) }
    }
    return items.value.none { it.shared }
}

// Tries again while the app is closed, and after the phone was restarted.
class ShareJob : JobService() {
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        work = CoroutineScope(Dispatchers.IO).launch {
            val done = outboxOf(this@ShareJob).sendShares()
            jobFinished(params, !done)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return true
    }

    companion object {
        fun arm(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java) ?: return
            if (jobs.getPendingJob(JOB_ID) != null) return
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, ShareJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setMinimumLatency(RETRY_MS)
                .setBackoffCriteria(RETRY_MS, JobInfo.BACKOFF_POLICY_LINEAR)
                .build()
            jobs.schedule(job)
        }
    }
}
