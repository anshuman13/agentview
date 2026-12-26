package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.CloseHeader
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TextField
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberCopyText
import io.github.anshuman13.tilework.rememberPasteText
import no.pradhan.agentview.nativeapp.ui.WhileStarted

private const val NOT_A_CODE = "That is not the code. Copy it from the sign-in page, then paste again."

// A sign-in that is under way, as a page of its own with one step at a time. Its page opens in the browser by itself.
@Composable
fun SignInPage(setup: SetupState, signing: Signing, modifier: Modifier = Modifier) {
    val uri = LocalUriHandler.current
    val open = { url: String ->
        runCatching { uri.openUri(url) }
        Unit
    }
    Column(modifier.fillMaxSize().background(palette.bg)) {
        CloseHeader(
            "Sign in to ${signInName(setup.accounts, signing)}",
            setup::cancel,
            title = true
        )
        when (val step = signing.step) {
            Step.Starting -> Loading("Getting the sign-in page")
            Step.Checking -> Loading("Checking the code")
            Step.Done -> Loading("Signed in")
            is Step.Paste -> StepBody { PasteCode(setup, step.url) { open(step.url) } }
            is Step.Type -> StepBody { TypeCode(setup, step, signing.notYet) { open(step.url) } }
            is Step.Failed -> ErrorState(step.why, small = false, onRetry = { setup.signIn(signing.id, open) })
        }
    }
}

@Composable
private fun StepBody(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tokens.listPad),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp6),
    content = content
)

// The code stays in plain remember: it must not be in the state Android saves.
@Composable
private fun ColumnScope.PasteCode(setup: SetupState, url: String, onOpen: () -> Unit) {
    val paste = rememberPasteText()
    val focus = remember { FocusRequester() }
    var code by remember { mutableStateOf("") }
    var wrong by remember { mutableStateOf(false) }
    val send = { text: String ->
        wrong = !isCode(text)
        if (!wrong) setup.sendCode(text)
    }
    WhileStarted {
        focus.requestFocus()
        setup.check(pressed = false)
    }
    Say("The sign-in page is open in your browser. Copy the code it shows, then come back.")
    TextField(
        code,
        {
            code = it
            wrong = false
        },
        Modifier.focusRequester(focus),
        placeholder = "Code",
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            imeAction = ImeAction.Send
        ),
        keyboardActions = KeyboardActions(onSend = { if (code.isNotBlank()) send(code) })
    )
    if (wrong) Text(NOT_A_CODE, style = Type.subheadline, color = palette.err)
    if (code.isBlank()) {
        Button("Paste code", { send(paste().orEmpty()) }, variant = ButtonVariant.Filled, fill = true)
    } else {
        Button("Send code", { send(code) }, variant = ButtonVariant.Filled, fill = true)
    }
    Muted("Wrong account in the browser? Copy the link and open it in a private window.")
    LinkButtons(url, onOpen)
}

@Composable
private fun ColumnScope.TypeCode(setup: SetupState, step: Step.Type, notYet: Boolean, onOpen: () -> Unit) {
    val copy = rememberCopyText()
    WhileStarted { setup.check(pressed = false) }
    Say(
        if (notYet) {
            "Not signed in yet. Type this code on the page, then check again."
        } else {
            "The sign-in page is open in your browser. Type this code there, then come back."
        }
    )
    SelectionContainer { Text(step.code, style = Type.headline.copy(fontFamily = Mono.fontFamily), color = palette.fg) }
    Button("Copy code", { copy(step.code, "Code") }, variant = ButtonVariant.Filled, fill = true)
    Button("Check now", { setup.check(pressed = true) }, fill = true)
    Muted("Wrong account in the browser? Copy the link and open it in a private window.")
    LinkButtons(step.url, onOpen)
}

@Composable
private fun LinkButtons(url: String, onOpen: () -> Unit) {
    val copy = rememberCopyText()
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Button("Copy link", { copy(url, "Link") })
        Button("Open again", onOpen)
    }
}

@Composable
private fun Say(text: String) = Text(text, style = Type.body, color = palette.fg)

@Composable
private fun Muted(text: String) = Text(text, style = Type.subheadline, color = palette.fgMuted)
