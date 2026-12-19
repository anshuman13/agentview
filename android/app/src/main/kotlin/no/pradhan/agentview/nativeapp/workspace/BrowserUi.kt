package no.pradhan.agentview.nativeapp.workspace

import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.devServers
import no.pradhan.agentview.nativeapp.net.LiveSocket
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.Tokens

// What the Chrome socket last said: connection state, tabs, the latest frame and its page size, and whether the
// last tap landed in a text field.
private class ChromeView {
    var state by mutableStateOf(ChromeMsg.State("connecting", "", false))
    var tabs by mutableStateOf(ChromeMsg.Tabs(emptyList(), null))
    var frame by mutableStateOf<ImageBitmap?>(null)
    var page by mutableStateOf(IntSize.Zero)
    var editable by mutableStateOf(false)
    val on get() = state.state == "on"
}

private fun decodeFrame(data: String) = runCatching {
    Base64.decode(
        data,
        Base64.DEFAULT
    ).let { BitmapFactory.decodeByteArray(it, 0, it.size) }
}.getOrNull()?.asImageBitmap()

@Composable
private fun rememberChromeSocket(hub: Hub, view: ChromeView): LiveSocket {
    val origin by hub.origin.collectAsStateWithLifecycle()
    val socket = remember(origin) {
        val main = Handler(Looper.getMainLooper())
        LiveSocket(hub.client, "${wsOrigin(origin)}/ws?chrome", onText = { text ->
            when (val m = parseChrome(text)) {
                is ChromeMsg.State -> main.post {
                    view.state = m
                    if (m.state != "on") view.frame = null
                }
                is ChromeMsg.Tabs -> main.post { view.tabs = m }
                is ChromeMsg.Frame -> decodeFrame(
                    m.data
                )?.let {
                    main.post {
                        view.frame = it
                        view.page = IntSize(m.w, m.h)
                    }
                }
                is ChromeMsg.Editable -> main.post { view.editable = m.on }
                is ChromeMsg.Picked -> main.post {
                    hub.elements.value = hub.elements.value + m.el
                    hub.notify("Added ${elementChip(m.el)} to the prompt")
                }
                null -> Unit
            }
        }, onDrop = {
            view.state = ChromeMsg.State("off", "server", false)
            view.frame = null
        })
    }
    DisposableEffect(socket) {
        socket.open()
        onDispose { socket.close() }
    }
    return socket
}

// Browser (web/src/workspace/BrowserPane.tsx): the streamed frames of the Mac's Chrome tab. A tap clicks the page, a
// drag
// scrolls it, and a tap in a text field opens the keyboard. Mark up draws on the frame and adds it to the prompt.
// Input,
// Back, Reload, picking a tab and connecting Chrome are writes and stay off in a read-only run.
@Composable
fun BrowserScreen(hub: Hub, onBack: () -> Unit) {
    val view = remember { ChromeView() }
    val socket = rememberChromeSocket(hub, view)
    fun sendJson(o: JsonObject) {
        if (hub.writes.allowed()) socket.send(o.toString())
    }
    fun send(t: String, extra: Map<String, String> = emptyMap()) = sendJson(chromeMessage(t, extra))
    val tab = currentTab(view.tabs)
    // Pick mode (web BrowserPane): Chrome outlines the element under a tap, which adds it to the prompt as a chip.
    var picking by remember { mutableStateOf(false) }
    var marking by remember { mutableStateOf(false) }
    val markup = remember { MarkupState() }
    val pickOn = picking && view.on
    DisposableEffect(pickOn, view.tabs.current) {
        if (pickOn) sendJson(pickMessage(true))
        onDispose { if (pickOn) sendJson(pickMessage(false)) }
    }
    // Dev servers (web ServersButton): listening ports run from the chat's folder; a tap opens one in the shown tab.
    var servers by remember { mutableStateOf<List<DevServer>?>(null) }
    var serversTick by remember { mutableStateOf(0) }
    LaunchedEffect(
        view.state.state,
        serversTick
    ) { if (view.on) servers = runCatching { hub.devServers() }.getOrNull() ?: servers }

    Column(Modifier.fillMaxSize()) {
        PageHeader("Browser", onBack, subtitle = tab?.let { { SlotText(tabTitle(it), maxLines = 1) } }) {
            val tools = view.on && !hub.readOnly
            if (tools) {
                IconBtn(
                    "inspect",
                    if (picking) "Stop picking" else "Pick an element",
                    {
                        picking = !picking
                        marking = false
                    },
                    on = picking
                )
            }
            if (tools) {
                IconBtn(
                    "edit",
                    if (marking) "Close markup" else "Mark up",
                    {
                        marking = !marking
                        picking = false
                    },
                    on = marking
                )
            }
            if (view.on) {
                MoreButton { close ->
                    MenuItem("Back", "arrow-left", {
                        close()
                        send("back")
                    })
                    MenuItem("Reload", "refresh", {
                        close()
                        send("reload")
                    })
                }
            }
        }
        Box(Modifier.weight(1f)) {
            PageBody {
                LazyColumn(Modifier.fillMaxSize()) {
                    when (view.state.state) {
                        "connecting" -> item {
                            EmptyState(
                                "Connecting to Chrome…",
                                if (view.state.own) null else "Allow remote debugging if Chrome asks",
                                icon = "globe",
                                small = false
                            )
                        }
                        "on" -> {
                            item {
                                val f = view.frame
                                if (f != null) {
                                    BrowserFrame(view, f, tab?.title, pickOn, marking, markup, ::sendJson)
                                } else {
                                    EmptyState(
                                        noFrameText(view.tabs.tabs.isNotEmpty()),
                                        "Pick a tab below",
                                        icon = "globe",
                                        small = false
                                    )
                                }
                            }
                            tabsSection(view.tabs, ::send)
                            servers?.let { devServersSection(it, hub.readOnly, { serversTick++ }, ::send) }
                        }
                        else -> item { ChromeOff(view.state) { send("setup") } }
                    }
                    item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
                }
            }
        }
        if (marking && view.on) MarkupBar(hub, markup, view.frame) { marking = false }
    }
}

// The frame itself: a tap clicks the page and a drag scrolls it (or a tap picks in pick mode), the markup layer on top,
// and the hidden field the phone keyboard types into while the page reports a text field.
@Composable
private fun BrowserFrame(
    view: ChromeView,
    frame: ImageBitmap,
    title: String?,
    pickOn: Boolean,
    marking: Boolean,
    markup: MarkupState,
    sendJson: (JsonObject) -> Unit
) {
    val page = view.page
    val kbdFocus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    var kbd by remember { mutableStateOf(TextFieldValue(KBD_SEED, TextRange(KBD_SEED.length))) }
    // The page reports after each tap whether it landed in a text field; the keyboard stays open only then.
    LaunchedEffect(
        view.editable
    ) {
        if (view.editable) {
            runCatching {
                kbdFocus.requestFocus()
                keyboard?.show()
            }
        } else {
            keyboard?.hide()
        }
    }
    Box {
        Image(
            frame,
            title,
            Modifier.fillMaxWidth().pointerInput(page, pickOn) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    if (pickOn) {
                        sendJson(pickAtMessage(down.position.x, down.position.y, size, page))
                        return@awaitEachGesture
                    }
                    sendJson(touchMessage("touchStart", down.position.x, down.position.y, size, page))
                    while (true) {
                        val c = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                        c.consume()
                        sendJson(
                            touchMessage(
                                if (c.pressed) "touchMove" else "touchEnd",
                                c.position.x,
                                c.position.y,
                                size,
                                page
                            )
                        )
                        if (!c.pressed) break
                    }
                }
            },
            contentScale = ContentScale.FillWidth
        )
        if (marking) MarkupLayer(markup, frame)
        BasicTextField(
            kbd,
            { v ->
                kbdInput(kbd.text, v.text).forEach { (t, value) -> sendJson(kbdMessage(t, value)) }
                kbd = if (kbdReset(v.text)) TextFieldValue(KBD_SEED, TextRange(KBD_SEED.length)) else v
            },
            Modifier.size(
                1.dp
            ).alpha(
                0f
            ).focusRequester(
                kbdFocus
            ),
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password)
        )
    }
}

private fun LazyListScope.tabsSection(tabs: ChromeMsg.Tabs, send: (String, Map<String, String>) -> Unit) {
    if (tabs.tabs.isEmpty()) return
    fun closeTab(id: String) = send("close", mapOf("id" to id))
    item { SectionHeader("Tabs", tabs.tabs.size.toString()) }
    item {
        Group {
            tabs.tabs.forEachIndexed { i, t ->
                if (i > 0) Hairline()
                ListRow(
                    tabTitle(t),
                    t.url,
                    selected = t.id == tabs.current,
                    onClick = { send("tab", mapOf("id" to t.id)) },
                    trailing = { IconBtn("close", "Close tab", { closeTab(t.id) }) }
                )
            }
        }
    }
}

private fun LazyListScope.devServersSection(
    list: List<DevServer>,
    readOnly: Boolean,
    onRefresh: () -> Unit,
    send: (String, Map<String, String>) -> Unit
) {
    fun open(d: DevServer) = send("nav", mapOf("url" to devServerUrl(d.port)))
    item {
        SectionHeader(
            "Dev servers",
            list.size.toString(),
            action = { IconBtn("refresh", "Find dev servers", onRefresh) }
        )
    }
    item {
        if (list.isEmpty()) {
            EmptyState("No dev servers running in this folder", null, icon = "server-process")
        } else {
            Group {
                val now = System.currentTimeMillis()
                list.forEachIndexed { i, d ->
                    if (i > 0) Hairline()
                    ListRow(
                        "${d.name} :${d.port}",
                        devServerStarted(d.startedAt, now),
                        leading = { AvIcon("server-process") },
                        oneLine = true,
                        onClick = if (readOnly) null else ({ open(d) })
                    )
                }
            }
        }
    }
}

@Composable
private fun ChromeOff(state: ChromeMsg.State, onSetup: () -> Unit) {
    val label = chromeSetupLabel(state.reason)
    EmptyState(
        "Show your Chrome here",
        chromeOffText(state),
        icon = "globe",
        small = false,
        action = label?.let { { Button(it, onSetup, variant = ButtonVariant.Filled, size = ButtonSize.Sm) } }
    )
}
