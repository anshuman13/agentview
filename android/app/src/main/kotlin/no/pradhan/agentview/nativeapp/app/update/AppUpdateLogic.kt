package no.pradhan.agentview.nativeapp.app.update

import no.pradhan.agentview.nativeapp.net.ApkVersion

// The in-app update: the Mac serves dist/AgentView.apk and GET /api/apk/version (server/src/http/openRoutes.ts) and
// sends app_update when a new build is ready. Ready installs on its own; Confirm is the fallback when Android asks.
sealed interface UpdateState {
    data object Hidden : UpdateState
    data object Building : UpdateState
    data class Ready(val versionName: String?) : UpdateState
    data class Confirm(val versionName: String?) : UpdateState
    data class Downloading(val pct: Int) : UpdateState
    data object NeedsPermission : UpdateState
    data object WrongKey : UpdateState
    data class Failed(val reason: String) : UpdateState
}

const val UPDATE_CHECK_MS = 60_000L

// At most one version request a minute, however often the app comes to the foreground.
fun shouldCheck(lastAt: Long, now: Long): Boolean = lastAt == 0L || now - lastAt >= UPDATE_CHECK_MS

fun nextState(installed: Long, server: ApkVersion?, readonly: Boolean): UpdateState = when {
    readonly || server == null -> UpdateState.Hidden
    server.building -> UpdateState.Building
    (server.versionCode ?: 0L) > installed -> UpdateState.Ready(server.versionName)
    else -> UpdateState.Hidden
}

// A fresh check never interrupts a download, and a state that waits for a tap stays until the user taps or the
// update goes away, so a failed or declined install is not retried on its own.
fun afterCheck(current: UpdateState, next: UpdateState): UpdateState = when {
    current is UpdateState.Downloading -> current
    next is UpdateState.Ready && current.waitsForTap() -> current
    else -> next
}

private fun UpdateState.waitsForTap() = this is UpdateState.NeedsPermission || this is UpdateState.WrongKey ||
    this is UpdateState.Failed || this is UpdateState.Confirm

// A newer build seen by a check or an app_update event downloads and installs without a tap.
fun autoInstall(state: UpdateState): Boolean = state is UpdateState.Ready

// What the downloaded APK says about itself, read with getPackageArchiveInfo before it goes to the installer.
data class ArchiveInfo(val packageName: String?, val versionCode: Long, val sameKey: Boolean)

// The state after checking a downloaded APK: null means install it. The versionCode is compared with the installed
// app, not the earlier version reply, since a rebuild on the Mac can finish in between.
fun archiveVerdict(own: String, installed: Long, apk: ArchiveInfo?): UpdateState? = when {
    apk?.packageName == null -> UpdateState.Failed("The download is not an APK")
    apk.packageName != own -> UpdateState.Failed("The download is another app")
    !apk.sameKey -> UpdateState.WrongKey
    apk.versionCode <= installed -> UpdateState.Hidden
    else -> null
}

fun bannerText(state: UpdateState): String? = when (state) {
    UpdateState.Hidden -> null
    UpdateState.Building -> "Building update"
    is UpdateState.Ready -> readyText(state.versionName)
    is UpdateState.Confirm -> readyText(state.versionName)
    is UpdateState.Downloading -> "Downloading update ${state.pct}%"
    UpdateState.NeedsPermission -> "Allow installs from AgentView, then tap again"
    UpdateState.WrongKey -> "Update is signed with another key"
    is UpdateState.Failed -> "Update failed: ${state.reason}"
}

private fun readyText(versionName: String?) = "Update ready" + (versionName?.let { ": $it" } ?: "")

// The banner's button, or null when there is nothing to tap.
fun bannerAction(state: UpdateState): String? = when (state) {
    is UpdateState.Ready, is UpdateState.Confirm -> "Install"
    UpdateState.NeedsPermission -> "Install"
    is UpdateState.Failed -> "Retry"
    else -> null
}
