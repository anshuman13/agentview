package no.pradhan.agentview.nativeapp.app.push

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.hub.DEFAULT_ORIGIN
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.sharedHttp
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import java.util.concurrent.TimeUnit
import org.unifiedpush.android.connector.PushService as ConnectorService

// Left out of Android's backup and device transfer (res/xml/backup_rules.xml, data_extraction_rules.xml).
private const val PUSH_PREFS = "push"
private const val HEALTH_TIMEOUT_S = 5L

// What the distributor tells Mekk, also with the app closed.
class PushService : ConnectorService() {
    private val push get() = pushOf(this)

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val keys = endpoint.pubKeySet ?: return push.failed(failureText(FailedReason.INTERNAL_ERROR), passing = false)
        push.newEndpoint(PushKeys(endpoint.url, keys.pubKey, keys.auth))
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) =
        push.failed(failureText(reason), reason == FailedReason.NETWORK || reason == FailedReason.INTERNAL_ERROR)

    override fun onUnregistered(instance: String) = push.lost("ntfy removed Mekk. Tap to set it up again")

    override fun onMessage(message: PushMessage, instance: String) {
        if (message.decrypted) receivePush(application, message.content)
    }
}

fun failureText(reason: FailedReason) = when (reason) {
    FailedReason.ACTION_REQUIRED -> "Open ntfy and allow UnifiedPush"
    FailedReason.NETWORK -> "ntfy has no connection. Tap to try again"
    FailedReason.VAPID_REQUIRED -> "This push app does not work with Mekk. Use ntfy"
    FailedReason.INTERNAL_ERROR -> "ntfy could not set it up. Tap to try again"
}

private var current: Pair<Context, Registration>? = null

// The process's one registration.
@Synchronized fun pushOf(context: Context): Registration {
    val app = context.applicationContext
    current?.let { (of, push) -> if (of === app) return push }
    val push = Registration(
        PrefsKeyValue(app.getSharedPreferences(PUSH_PREFS, Context.MODE_PRIVATE)),
        UnifiedPushDistributor(app),
        HttpPushNet(),
        CoroutineScope(SupervisorJob() + Dispatchers.IO),
        { savedOrigin(app) },
        { AppState.readOnly }
    )
    current = app to push
    return push
}

private var log: Pair<Context, NoticeLog>? = null

// One per process, for the notices of the stream and the pushes.
@Synchronized fun noticeLogOf(context: Context): NoticeLog {
    val app = context.applicationContext
    log?.let { (of, kept) -> if (of === app) return kept }
    return NoticeLog(PrefsKeyValue(app.getSharedPreferences(PUSH_PREFS, Context.MODE_PRIVATE))).also { log = app to it }
}

fun savedOrigin(context: Context): String =
    context.getSharedPreferences("agentview", Context.MODE_PRIVATE).getString("origin", null) ?: DEFAULT_ORIGIN

private class UnifiedPushDistributor(private val app: Context) : Distributor {
    override fun installed() = UnifiedPush.getDistributors(app).isNotEmpty()
    override fun chosen() = UnifiedPush.getSavedDistributor(app)
    override fun register() = UnifiedPush.register(app)
    override fun unregister() = UnifiedPush.unregister(app)

    override fun renew() {
        val same = chosen()
        unregister()
        if (same != null) UnifiedPush.saveDistributor(app, same)
        register()
    }
}

class HttpPushNet : PushNet {
    private val health = sharedHttp.newBuilder().followRedirects(false)
        .callTimeout(HEALTH_TIMEOUT_S, TimeUnit.SECONDS).build()

    override suspend fun register(base: String, path: String, keys: PushKeys): PushReply {
        val body = buildJsonObject {
            put("endpoint", keys.endpoint)
            put("p256dh", keys.p256dh)
            put("auth", keys.auth)
        }
        return protocolJson.decodeFromString(PushReply.serializer(), Api({ base }).post(path, body.toString()))
    }

    override suspend fun remove(base: String, path: String, endpoint: String) {
        Api({ base }).post(path, buildJsonObject { put("endpoint", endpoint) }.toString())
    }

    override suspend fun healthy(endpoint: String) = withContext(Dispatchers.IO) {
        attempt {
            val url = endpoint.toHttpUrl().resolve("/v1/health")!!
            health.newCall(Request.Builder().url(url).build()).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }
}
