package no.pradhan.agentview.nativeapp

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.BuildQuestion
import no.pradhan.agentview.nativeapp.app.EXTRA_ANSWER
import no.pradhan.agentview.nativeapp.app.EXTRA_BUILD
import no.pradhan.agentview.nativeapp.app.EXTRA_CHANNEL
import no.pradhan.agentview.nativeapp.app.EXTRA_CHAT
import no.pradhan.agentview.nativeapp.app.EXTRA_LINK
import no.pradhan.agentview.nativeapp.app.EXTRA_NOTICE_ID
import no.pradhan.agentview.nativeapp.app.EXTRA_ORIGIN
import no.pradhan.agentview.nativeapp.app.EXTRA_READONLY
import no.pradhan.agentview.nativeapp.app.EXTRA_REQUEST
import no.pradhan.agentview.nativeapp.app.EXTRA_URL
import no.pradhan.agentview.nativeapp.app.KEY_REPLY
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.NoticeOp
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.answerBuild
import no.pradhan.agentview.nativeapp.app.push.pushOf
import no.pradhan.agentview.nativeapp.app.push.savedOrigin
import no.pradhan.agentview.nativeapp.app.runCall
import no.pradhan.agentview.nativeapp.app.runNoticeAction
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.BuildApi
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.sharedHttp
import java.util.concurrent.TimeUnit

// The buttons on a notification: Allow, Deny and Reply send the same commands as the buttons in the chat, an answer to
// a build what its page sends, and Mordin's call Mordin.
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        fun extra(key: String) = intent.getStringExtra(key).orEmpty()
        val id = intent.getIntExtra(EXTRA_NOTICE_ID, 0)
        val channel = extra(EXTRA_CHANNEL).ifEmpty { NoticeKind.Approval.channel }
        val readOnly = AppState.readOnly || intent.getBooleanExtra(EXTRA_READONLY, false)
        val op = intent.action.orEmpty()
        val app = context.applicationContext as Application
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                if (op == NoticeOp.CALL) {
                    val hub = pushOf(app).state.value.hub
                    val result = runCall(extra(EXTRA_URL), hub, readOnly) { Api({ it }, quickHttp).post("", "") }
                    Notifier(app).settleCall(id, channel, extra(EXTRA_LINK), result)
                } else if (op == NoticeOp.BUILD) {
                    val question = protocolJson.decodeFromString<BuildQuestion>(extra(EXTRA_BUILD))
                    val build = BuildApi(Api({ extra(EXTRA_ORIGIN).ifEmpty { savedOrigin(app) } }, quickHttp))
                    val result = answerBuild(build, readOnly, extra(EXTRA_CHAT), question, extra(EXTRA_ANSWER))
                    Notifier(app).settle(id, channel, extra(EXTRA_LINK), result)
                } else {
                    val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_REPLY)?.toString()
                        ?: extra(EXTRA_ANSWER)
                    val api = Api({ extra(EXTRA_ORIGIN).ifEmpty { savedOrigin(app) } }, quickHttp)
                    val result = runNoticeAction(api, readOnly, op, extra(EXTRA_CHAT), text, extra(EXTRA_REQUEST))
                    Notifier(app).settle(id, channel, extra(EXTRA_LINK), result)
                }
            } finally {
                pending.finish()
            }
        }
    }
}

// Android ends a receiver that takes much longer.
private const val CALL_TIMEOUT_S = 15L
private val quickHttp by lazy { sharedHttp.newBuilder().callTimeout(CALL_TIMEOUT_S, TimeUnit.SECONDS).build() }
