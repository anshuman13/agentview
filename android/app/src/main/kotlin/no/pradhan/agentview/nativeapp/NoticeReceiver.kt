package no.pradhan.agentview.nativeapp

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.ActionResult
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.EXTRA_ANSWER
import no.pradhan.agentview.nativeapp.app.EXTRA_CHANNEL
import no.pradhan.agentview.nativeapp.app.EXTRA_CHAT
import no.pradhan.agentview.nativeapp.app.EXTRA_LINK
import no.pradhan.agentview.nativeapp.app.EXTRA_NOTICE
import no.pradhan.agentview.nativeapp.app.EXTRA_NOTICE_ID
import no.pradhan.agentview.nativeapp.app.EXTRA_ORIGIN
import no.pradhan.agentview.nativeapp.app.EXTRA_READONLY
import no.pradhan.agentview.nativeapp.app.EXTRA_URL
import no.pradhan.agentview.nativeapp.app.KEY_REPLY
import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.NoticeOp
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.keptOf
import no.pradhan.agentview.nativeapp.app.push.pushOf
import no.pradhan.agentview.nativeapp.app.quickHttp
import no.pradhan.agentview.nativeapp.app.runCall
import no.pradhan.agentview.nativeapp.app.runNoticeAction
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.protocolJson

// The buttons on a notification: Allow, Deny and Reply send the same commands as the buttons in the chat, an answer to
// a build what its page sends, and Mordin's call Mordin. What a chat or a build asked is answered through KeptAnswers.
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as Application
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                press(app, intent)
            } finally {
                pending.finish()
            }
        }
    }

    private suspend fun press(app: Application, intent: Intent) {
        fun extra(key: String) = intent.getStringExtra(key).orEmpty()
        val id = intent.getIntExtra(EXTRA_NOTICE_ID, 0)
        val channel = extra(EXTRA_CHANNEL).ifEmpty { NoticeKind.Approval.channel }
        val readOnly = AppState.readOnly || intent.getBooleanExtra(EXTRA_READONLY, false)
        val op = intent.action.orEmpty()
        val link = extra(EXTRA_LINK)
        when {
            op == NoticeOp.CALL -> {
                val hub = pushOf(app).state.value.hub
                val result = runCall(extra(EXTRA_URL), hub, readOnly) { Api({ it }, quickHttp).post("", "") }
                Notifier(app).settleCall(id, channel, link, result)
            }
            op == NoticeOp.KEPT_BACK -> keptOf(app).takeBack(extra(EXTRA_ANSWER))
            readOnly -> if (op != NoticeOp.KEPT_DUE) Notifier(app).settle(id, channel, link, ActionResult.ReadOnly)
            op == NoticeOp.KEPT_DUE -> keptOf(app).sendAll()
            op == NoticeOp.KEPT_RETRY -> keptOf(app).sendAll(extra(EXTRA_ANSWER))
            op == NoticeOp.STOP -> {
                val api = Api({ extra(EXTRA_ORIGIN) }, quickHttp)
                Notifier(app).settle(id, channel, link, runNoticeAction(api, false, op, extra(EXTRA_CHAT)))
            }
            else -> {
                val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_REPLY)?.toString()
                val notice = protocolJson.decodeFromString<Notice>(extra(EXTRA_NOTICE))
                keptOf(app).answer(notice, op, text ?: extra(EXTRA_ANSWER))
            }
        }
    }
}
