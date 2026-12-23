package no.pradhan.agentview.nativeapp.chat.router

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.PullToRefresh
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.workspace.Hint

// Settings, OpenRouter: the key while there is none, then only the model new chats use. The key itself is changed from
// the menu.
@Composable
fun RouterPage(hub: Hub, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val router = rememberRouter(hub, fresh = true)
    val view = router.view
    var replace by remember { mutableStateOf(false) }
    var remove by remember { mutableStateOf(false) }
    Column(modifier.fillMaxSize().background(av.bg)) {
        PageHeader("OpenRouter", onBack) {
            if (view?.hasKey == true && !hub.readOnly) {
                MoreButton { close ->
                    MenuItem("Replace key", "key", {
                        close()
                        replace = true
                    })
                    MenuItem("Remove key", "trash", {
                        close()
                        remove = true
                    }, danger = true)
                }
            }
        }
        PullToRefresh(router.busy && view != null, { router.read(true) }, Modifier.weight(1f)) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp16)) {
                RouterBody(hub, router)
            }
        }
    }
    if (replace) ReplaceKeySheet(router) { replace = false }
    if (remove) {
        ConfirmDialog(
            "Remove the OpenRouter key?",
            "Chats with OpenRouter's models stop until you add a key again.",
            "Remove key",
            router::removeKey,
            onDismiss = { remove = false }
        )
    }
}

@Composable
private fun RouterBody(hub: Hub, router: RouterState) {
    val view = router.view
    Column {
        when {
            view == null -> NoModels(router)
            view.hasKey -> {
                router.failed?.let { Hint(it, av.err) }
                RouterModels(
                    router,
                    view,
                    view.selection?.id,
                    "Used for new chats",
                    enabled = !hub.readOnly,
                    onUse = router::use
                )
            }
            hub.readOnly -> Hint("No key is saved on the Mac")
            else -> KeyForm(router, "Save", {}, Modifier.padding(Tokens.listPad))
        }
    }
}

// The key stays in plain remember, so Android does not save it with the page, and it goes when the Mac has it.
@Composable
private fun KeyForm(router: RouterState, action: String, onDone: () -> Unit, modifier: Modifier = Modifier) {
    var key by remember { mutableStateOf("") }
    val save = {
        if (key.isNotBlank() && !router.busy) {
            router.saveKey(key) {
                key = ""
                onDone()
            }
        }
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        Text(
            "Pay per use for models from many makers. The key is kept on your Mac.",
            style = Type.body,
            color = av.fg
        )
        TextField(
            key,
            { key = it },
            placeholder = "OpenRouter key",
            singleLine = true,
            keyboardOptions = KeyboardOptions(
                autoCorrectEnabled = false,
                keyboardType = KeyboardType.Password,
                imeAction = ImeAction.Done
            ),
            keyboardActions = KeyboardActions(onDone = { save() })
        )
        router.failed?.let { Text(it, style = Type.subheadline, color = av.err) }
        Button(
            action,
            save,
            variant = ButtonVariant.Filled,
            enabled = key.isNotBlank() && !router.busy,
            fill = true
        )
    }
}

@Composable
private fun ReplaceKeySheet(router: RouterState, onDismiss: () -> Unit) =
    Sheet(onDismiss, "Replace the key?", full = false) {
        KeyForm(router, "Replace", onDismiss)
        Button("Cancel", onDismiss, Modifier.padding(top = Tokens.sp4), fill = true)
    }
