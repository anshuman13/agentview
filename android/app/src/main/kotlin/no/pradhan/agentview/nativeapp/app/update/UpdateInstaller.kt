package no.pradhan.agentview.nativeapp.app.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.pm.PackageInfoCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.TimeUnit

// Between the install receiver, the Hub and the Activity: Android 14+ blocks an installer screen started from the
// background, so the Activity launches `launch` (the confirm or the permission screen) now or when next resumed.
object UpdateEvents {
    val launch = MutableStateFlow<Intent?>(null)
    val confirm = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val failed = MutableSharedFlow<String>(extraBufferCapacity = 1)
}

// Downloads the Mac's APK into the cache, checks it is this app signed with the same key, and hands it to
// PackageInstaller. Android's own confirm dialog still appears.
class UpdateInstaller(private val context: Context, http: OkHttpClient) {
    private val http = http.newBuilder().readTimeout(DOWNLOAD_TIMEOUT_S, TimeUnit.SECONDS).build()
    private val pm = context.packageManager

    fun installed(): Long = PackageInfoCompat.getLongVersionCode(pm.getPackageInfo(context.packageName, 0))

    fun canInstall(): Boolean = pm.canRequestPackageInstalls()

    fun permissionIntent(): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))

    suspend fun download(url: String, progress: (Int) -> Unit): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "update").apply { mkdirs() }
        val part = File(dir, "AgentView.apk.part")
        http.newCall(Request.Builder().url(url).build()).execute().use { r ->
            if (!r.isSuccessful) throw IOException("the Mac said ${r.code}")
            val total = r.body.contentLength()
            r.body.byteStream().use { input -> part.outputStream().use { copy(input, it, total, progress) } }
        }
        File(dir, "AgentView.apk").also { part.renameTo(it) }
    }

    // Copies with the percent done, reported each time it changes.
    private fun copy(input: InputStream, out: OutputStream, total: Long, progress: (Int) -> Unit) {
        val buf = ByteArray(BUFFER)
        var done = 0L
        var shown = -1
        while (true) {
            val n = input.read(buf)
            if (n < 0) return
            out.write(buf, 0, n)
            done += n
            val pct = if (total > 0) (done * PERCENT / total).toInt() else 0
            if (pct != shown) progress(pct).also { shown = pct }
        }
    }

    fun inspect(apk: File): ArchiveInfo? {
        val info = archiveInfo(apk) ?: return null
        val own = signers(pm.getPackageInfo(context.packageName, signingFlag()))
        val theirs = signers(info)
        return ArchiveInfo(
            info.packageName,
            PackageInfoCompat.getLongVersionCode(info),
            theirs.isNotEmpty() && theirs == own
        )
    }

    suspend fun install(apk: File) = withContext(Dispatchers.IO) {
        val installer = pm.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            // Silent once this app is the installer of record (after its first self-update); the first one asks.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("AgentView.apk", 0, apk.length()).use { out ->
                apk.inputStream().use { it.copyTo(out) }
                session.fsync(out)
            }
            // Explicit (component set) and mutable, so the installer can fill in the status extras.
            val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            val done = PendingIntent.getBroadcast(
                context,
                id,
                Intent(context, InstallReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or mutable
            )
            session.commit(done.intentSender)
        }
    }

    @Suppress("DEPRECATION")
    private fun archiveInfo(apk: File): PackageInfo? = pm.getPackageArchiveInfo(apk.path, signingFlag())

    @Suppress("DEPRECATION")
    private fun signingFlag() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        PackageManager.GET_SIGNING_CERTIFICATES
    } else {
        PackageManager.GET_SIGNATURES
    }

    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners
        } else {
            info.signatures
        }
        return sigs.orEmpty().map { it.toCharsString() }.toSet()
    }
}

// PackageInstaller reports here. A confirm step goes to the Activity; a failure goes to the Hub's banner. On success
// the app is replaced and restarts, so there is nothing to do.
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> confirm(intent)?.let {
                UpdateEvents.launch.value = it
                UpdateEvents.confirm.tryEmit(Unit)
            }
            PackageInstaller.STATUS_SUCCESS -> Unit
            else -> UpdateEvents.failed.tryEmit(
                intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "install status $status"
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun confirm(intent: Intent): Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
    } else {
        intent.getParcelableExtra(Intent.EXTRA_INTENT)
    }
}

private const val DOWNLOAD_TIMEOUT_S = 60L
private const val BUFFER = 64 * 1024
private const val PERCENT = 100
