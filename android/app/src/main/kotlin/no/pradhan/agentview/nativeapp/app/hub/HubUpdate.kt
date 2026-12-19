package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.update.UpdateEvents
import no.pradhan.agentview.nativeapp.app.update.UpdateState
import no.pradhan.agentview.nativeapp.app.update.afterCheck
import no.pradhan.agentview.nativeapp.app.update.archiveVerdict
import no.pradhan.agentview.nativeapp.app.update.autoInstall
import no.pradhan.agentview.nativeapp.app.update.nextState
import no.pradhan.agentview.nativeapp.app.update.shouldCheck
import no.pradhan.agentview.nativeapp.net.attempt

// Asks the Mac which phone build it serves: from MainActivity's onStart at most once a minute, and right away on an
// app_update event. A newer build installs without a tap.
fun Hub.checkUpdate(force: Boolean = false, now: Long = System.currentTimeMillis()) {
    if (readOnly) {
        update.value = UpdateState.Hidden
        return
    }
    if (!force && !shouldCheck(updateCheckedAt, now)) return
    updateCheckedAt = now
    viewModelScope.launch {
        val v = attempt { api.apkVersion() }.getOrNull() ?: return@launch
        val installed = attempt { installer.installed() }.getOrNull() ?: return@launch
        update.value = afterCheck(update.value, nextState(installed, v, readOnly))
        if (autoInstall(update.value)) startUpdate(auto = true)
    }
}

// Downloads, checks and installs the Mac's APK. Only a tap opens the "Install unknown apps" setting.
fun Hub.startUpdate(auto: Boolean = false) {
    if (readOnly || update.value is UpdateState.Downloading) return
    if (!installer.canInstall()) {
        update.value = UpdateState.NeedsPermission
        if (!auto) UpdateEvents.launch.value = installer.permissionIntent()
        return
    }
    val name = (update.value as? UpdateState.Ready)?.versionName ?: (update.value as? UpdateState.Confirm)?.versionName
    updateName = name
    update.value = UpdateState.Downloading(0)
    viewModelScope.launch {
        update.value = attempt {
            val file = installer.download("${origin.value}/api/app.apk") { update.value = UpdateState.Downloading(it) }
            archiveVerdict(app.packageName, installer.installed(), installer.inspect(file))
                ?: UpdateState.Downloading(PERCENT_DONE).also { installer.install(file) }
        }.getOrElse { UpdateState.Failed(it.message ?: "download failed") }
    }
}

// The installer's answers: Android wants a confirm tap (the Activity shows it), or the install failed.
internal fun Hub.watchInstaller() {
    viewModelScope.launch { UpdateEvents.confirm.collect { update.value = UpdateState.Confirm(updateName) } }
    viewModelScope.launch { UpdateEvents.failed.collect { update.value = UpdateState.Failed(it) } }
}

private const val PERCENT_DONE = 100
