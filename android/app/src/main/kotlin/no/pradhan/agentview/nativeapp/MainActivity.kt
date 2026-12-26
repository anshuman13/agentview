package no.pradhan.agentview.nativeapp

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.App
import no.pradhan.agentview.nativeapp.app.address.askAddress
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.checkUpdate
import no.pradhan.agentview.nativeapp.app.hub.follow
import no.pradhan.agentview.nativeapp.app.hub.loadFixture
import no.pradhan.agentview.nativeapp.app.hub.refreshNotices
import no.pradhan.agentview.nativeapp.app.hub.saveOrigin
import no.pradhan.agentview.nativeapp.app.isTestBuild
import no.pradhan.agentview.nativeapp.app.macUrl
import no.pradhan.agentview.nativeapp.app.parseDeepLink
import no.pradhan.agentview.nativeapp.app.share.receive
import no.pradhan.agentview.nativeapp.app.update.UpdateEvents
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme

class MainActivity : ComponentActivity() {
    private val hub: Hub by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        askNotifications(false)
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) {
            handle(intent, starts = true)
        }
        lifecycleScope.launch { hub.wantsPermission.collect { askNotifications(true) } }
        // The installer's confirm screen and the "Install unknown apps" setting, shown only while in front (Android
        // 14+ blocks them from the background).
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                UpdateEvents.launch.filterNotNull().collect {
                    UpdateEvents.launch.value = null
                    runCatching { startActivity(it) }
                }
            }
        }
        // Reconnect each time the app returns to the foreground; close the stream in the background.
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(
                owner: LifecycleOwner
            ) {
                hub.foreground = true
                hub.refreshNotices()
                lifecycleScope.launch(
                    Dispatchers.IO
                ) { hub.notifier.clearChats() }
                hub.push.start()
                hub.connect()
                hub.checkUpdate()
            }

            override fun onStop(
                owner: LifecycleOwner
            ) {
                hub.foreground = false
                hub.close()
                if (!hub.wantsStream()) hub.disconnect()
            }
        })
        setContent {
            val theme by hub.theme.collectAsStateWithLifecycle()
            val look by hub.look.collectAsStateWithLifecycle()
            AgentViewTheme(theme, look) { App(hub) }
        }
    }

    private val permission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { hub.refreshNotices() }

    // Android 13+ asks once on launch, like the web app on the first click; the Settings toggle forces it.
    private fun askNotifications(force: Boolean) {
        val prefs = getSharedPreferences("agentview", 0)
        val asked = prefs.getBoolean("notifyAsked", false)
        if (force) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                (!asked || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))
            ) {
                prefs.edit().putBoolean("notifyAsked", true).apply()
                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                startActivity(
                    Intent(
                        android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS
                    ).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                )
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hub.notifier.granted() && !asked) {
            prefs.edit().putBoolean("notifyAsked", true).apply()
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent, starts: Boolean = false) {
        val test = isTestBuild(this)
        if (test && intent.hasExtra("readonly")) hub.readOnly = intent.getBooleanExtra("readonly", false)
        // Any app or web link can send an address, so only a test uses it without a question.
        val address = intent.getStringExtra("origin").orEmpty()
        if (test && !intent.getBooleanExtra("ask", false)) {
            if (macUrl(address) != hub.origin.value) hub.saveOrigin(address)
        } else if (hub.askAddress(address)) {
            return
        }
        takeShared(intent)
        parseDeepLink(intent.dataString)?.let { hub.follow(it.copy(starts = starts)) }
        if (test) loadFixture(intent)
    }

    private fun loadFixture(intent: Intent) {
        intent.getStringExtra(
            "fixture"
        )?.let {
            hub.loadFixture(
                it,
                intent.getStringExtra("fixtureStream"),
                intent.getLongExtra("chunkMs", FIXTURE_CHUNK_MS)
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun takeShared(intent: Intent) {
        val files = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> return
        }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        if (!text.isNullOrBlank() || files.isNotEmpty()) {
            hub.receive(text, intent.getStringExtra(Intent.EXTRA_SUBJECT), files)
        }
    }
}

private const val FIXTURE_CHUNK_MS = 100L
