package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.runtime.Composable
import androidx.lifecycle.compose.LifecycleStartEffect
import no.pradhan.agentview.nativeapp.app.hub.Hub

// When you last looked at the running build of a chat, kept on this phone.

private fun lookKey(chat: String) = "build-look:$chat"

private fun Hub.lastLook(chat: String) = prefs.getLong(lookKey(chat), 0L)

private fun Hub.saveLook(chat: String) =
    prefs.edit().putLong(lookKey(chat), System.currentTimeMillis()).apply()

// A look lasts until you leave the chat or the app, so what is new stays when you open a part and come back. It counts
// only when the running build was on the page.
@Composable
internal fun KeepLook(page: BuildPage) = LifecycleStartEffect(page) {
    page.since = page.hub.lastLook(page.chat)
    onStopOrDispose {
        if (page.looked) page.hub.saveLook(page.chat)
        page.looked = false
    }
}

@Composable
internal fun NoteLook(page: BuildPage) = LifecycleStartEffect(page) {
    page.looked = true
    onStopOrDispose {}
}
