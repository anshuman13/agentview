package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.openConnectors
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MonoFont
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// What setup still needs or what broke, each with its fix, first in the Status sheet. onLeave closes the sheet when a
// fix is on another page.
@Composable
internal fun SetupList(hub: Hub, onLeave: () -> Unit) {
    val rows = hub.setup.rows
    if (rows.isEmpty()) return
    Column {
        SectionHeader("Setup")
        rows.forEach { SetupRowView(hub, it, onLeave) }
    }
}

@Composable
private fun SetupRowView(hub: Hub, row: SetupRow, onLeave: () -> Unit) {
    val setup = hub.setup
    val action = if (hub.readOnly) null else row.button
    val signing = setup.signingOf(row)
    Column {
        ListRow(
            row.text,
            leading = {
                if (row.state == "missing") AvIcon("info") else AvIcon("warning", tint = av.warn)
            },
            dense = true,
            trailing = {
                when {
                    setup.busy == row.id -> Note("Working")
                    action != null && signing == null -> ActionButton(hub, row, action, onLeave)
                }
            }
        )
        val why = setup.failed?.takeIf { it.first == row.id }?.second
        if (why != null || signing != null) Under(setup, why, signing)
    }
}

@Composable
private fun Under(setup: SetupState, why: String?, signing: Signing?) = Column(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp8),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    if (why != null) Text(why, style = Type.footnote, color = av.err)
    if (signing != null) SignInSteps(setup, signing)
}

@Composable
private fun ActionButton(hub: Hub, row: SetupRow, action: SetupAction, onLeave: () -> Unit) {
    val uri = LocalUriHandler.current
    val copy = rememberCopyText()
    val terminal = action.kind == "terminal"
    Button(if (terminal) "Copy command" else action.label, {
        when (action.kind) {
            "signin" -> hub.setup.signIn(action.value) { runCatching { uri.openUri(it) } }
            "terminal" -> copy(action.value, "Command", "Run it in a terminal on the Mac")
            "post" -> hub.setup.post(row, action.value)
            "connectors" -> hub.openConnectors(action.value) { if (it) hub.notify("claude.ai opened on the Mac") }
            "page" -> {
                onLeave()
                hub.link.value = DeepLink(page = "settings", slug = action.value)
            }
            else -> hub.setup.recheck(row)
        }
    }, size = ButtonSize.Sm)
}

@Composable
private fun Note(text: String) = Text(text, style = Type.footnote, color = av.fgMuted)

// The open sign-in: what to do on its page, and the field for its code.
@Composable
internal fun SignInSteps(setup: SetupState, signing: Signing, modifier: Modifier = Modifier) = Column(
    modifier,
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    val uri = LocalUriHandler.current
    val open = { url: String ->
        runCatching { uri.openUri(url) }
        Unit
    }
    when (val step = signing.step) {
        Step.Starting -> Waiting("Getting the sign-in page", setup)
        is Step.Paste -> PasteCode(setup, step) { open(step.url) }
        is Step.Type -> TypeCode(setup, step, signing.notYet) { open(step.url) }
        Step.Checking -> Waiting("Checking the code", setup)
        Step.Done -> Text("Signed in", style = Type.footnote, color = av.ok)
        is Step.Failed -> {
            Text(step.why, style = Type.footnote, color = av.err)
            Actions {
                Button("Try again", { setup.signIn(signing.id, open) }, size = ButtonSize.Sm)
                Button("Close", setup::cancel, size = ButtonSize.Sm)
            }
        }
    }
}

@Composable
private fun Actions(content: @Composable () -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) { content() }

@Composable
private fun Waiting(text: String, setup: SetupState) {
    Note(text)
    Cancel(setup)
}

@Composable
private fun Cancel(setup: SetupState) =
    Button("Cancel", setup::cancel, size = ButtonSize.Sm)

@Composable
private fun PasteCode(setup: SetupState, step: Step.Paste, onOpen: () -> Unit) {
    val copy = rememberCopyText()
    var code by rememberSaveable { mutableStateOf("") }
    val send = { if (code.isNotBlank()) setup.sendCode(code) }
    Note(whereToOpen(step.slot))
    Actions {
        Button("Open page", onOpen, size = ButtonSize.Sm)
        Button("Copy link", { copy(step.url, "Link") }, size = ButtonSize.Sm)
    }
    Note("Then paste the code the page shows")
    TextField(
        code,
        { code = it },
        placeholder = "Code",
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            imeAction = ImeAction.Send
        ),
        keyboardActions = KeyboardActions(onSend = { send() })
    )
    Actions {
        Button(
            "Send code",
            send,
            variant = ButtonVariant.Filled,
            size = ButtonSize.Sm,
            enabled = code.isNotBlank()
        )
        Cancel(setup)
    }
}

@Composable
private fun TypeCode(setup: SetupState, step: Step.Type, notYet: Boolean, onOpen: () -> Unit) {
    val copy = rememberCopyText()
    Note(
        if (notYet) {
            "Not signed in yet. Type this code on the page, then check again"
        } else {
            "Type this code on the page that opened, then come back here"
        }
    )
    SelectionContainer { Text(step.code, style = Type.headline.copy(fontFamily = MonoFont), color = av.fg) }
    Actions {
        Button("Copy code", { copy(step.code, "Code") }, size = ButtonSize.Sm)
        Button("Open page", onOpen, size = ButtonSize.Sm)
        Button("Copy link", { copy(step.url, "Link") }, size = ButtonSize.Sm)
        Button("Check", { setup.check(pressed = true) }, size = ButtonSize.Sm)
        Cancel(setup)
    }
}
