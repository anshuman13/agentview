package no.pradhan.agentview.nativeapp.workspace

import android.net.Uri
import android.view.MotionEvent
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterExitState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deleteSketch
import no.pradhan.agentview.nativeapp.app.hub.readFile
import no.pradhan.agentview.nativeapp.app.hub.renameSketch
import no.pradhan.agentview.nativeapp.app.hub.sketches
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Card
import no.pradhan.agentview.nativeapp.ui.CardGrid
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hint
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.motionOff
import no.pradhan.agentview.nativeapp.ui.pushTransition
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.shownRows
import kotlin.math.abs

private const val FOLD = 5
private const val MOVED = "It may have moved or been deleted"

internal fun parseSketches(body: String): List<SketchFile> = protocolJson.decodeFromString(
    ListSerializer(SketchFile.serializer()),
    body
)

// Sketches: the mockups the agent wrote with /sketch, and a frame that shows one.
@Composable
fun SketchesScreen(hub: Hub, direct: String, onBack: () -> Unit) {
    // A sketch opened from a chat shows by its path, without the list, and Back returns to that chat.
    if (direct.isNotEmpty()) {
        return SketchView(hub, SketchFile(sketchName(direct), direct), ready = true, onBack = onBack)
    }
    val chat by hub.store.state.select { it.shownId }
    val (load, reload) = rememberLoad(chat) { hub.sketches() }
    var open by rememberSaveable(chat) { mutableStateOf<String?>(null) }
    var want by remember { mutableStateOf<String?>(null) }
    val slug by hub.sketchSlug.collectAsStateWithLifecycle()
    LaunchedEffect(slug) {
        slug?.let {
            want = it
            hub.sketchSlug.value = null
        }
    }
    val sketches = load.data
    LaunchedEffect(want, load.busy) {
        val w = want ?: return@LaunchedEffect
        if (!load.busy) {
            open = w.takeIf { sketchOpenable(it, sketches.orEmpty().map { s -> s.name }) }
            want = null
        }
    }
    val file = sketches?.firstOrNull { it.name == open }
    TellPage {
        pageText("Sketches", file?.name) {
            fact("Open sketch", file?.path)
            if (file == null) list("Sketches", sketches.orEmpty().map { it.name })
        }
    }
    val still = motionOff()
    val scroll = rememberScrollState()
    // The list stays composed under the open sketch, so its thumbnail WebViews are not destroyed (which restarted the
    // renderer and left the sketch blank and headerless for a second). Zoom in on open and out on back (web: the
    // sk-zoom
    // view transition), instant at animator scale 0.
    Box(Modifier.fillMaxSize()) {
        Box(if (file != null) Modifier.fillMaxSize().clearAndSetSemantics {} else Modifier.fillMaxSize()) {
            SketchList(hub, load, reload, scroll, onBack) { open = it }
        }
        AnimatedContent(
            file,
            Modifier.fillMaxSize(),
            transitionSpec = { pushTransition(still, zoom = true) },
            label = "sketch"
        ) { shown ->
            if (shown != null) {
                Box(
                    Modifier.fillMaxSize().background(av.bg).clickable(indication = null, interactionSource = null) {}
                ) {
                    // A WebView ignores the Compose fade and scale, so the frame joins once the zoom has settled.
                    SketchView(
                        hub,
                        shown,
                        ready = transition.currentState == EnterExitState.Visible,
                        onBack = { open = null }
                    )
                }
            }
        }
    }
}

@Composable
private fun SketchList(
    hub: Hub,
    load: Loaded<List<SketchFile>>,
    reload: () -> Unit,
    scroll: ScrollState,
    onBack: () -> Unit,
    onOpen: (String) -> Unit
) {
    val chat by hub.store.state.select { it.shownId }
    var query by rememberSaveable(chat) { mutableStateOf("") }
    val sketches = load.data
    Column(Modifier.fillMaxSize()) {
        PageHeader("Sketches", onBack) { IconBtn("refresh", "Refresh", reload) }
        PageBody {
            when {
                sketches == null -> LoadState("the sketches", load, reload)
                sketches.isEmpty() -> EmptyState("No sketches yet", small = false, action = {
                    Button("New sketch", { newSketch(hub) }, variant = ButtonVariant.Filled)
                })
                else -> Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                    LoadState("the sketches", load, reload)
                    if (sketches.size > SKETCH_SEARCH_MIN) SearchField(query, { query = it }, "Search sketches")
                    SketchCards(hub, sketches, query, reload, onOpen)
                    Spacer(Modifier.padding(bottom = Tokens.sp16))
                }
            }
        }
    }
}

@Composable
private fun SketchCards(
    hub: Hub,
    sketches: List<SketchFile>,
    query: String,
    reload: () -> Unit,
    onOpen: (String) -> Unit
) {
    val chat by hub.store.state.select { it.shownId }
    var all by rememberSaveable(chat) { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<SketchFile?>(null) }
    var deleting by remember { mutableStateOf<SketchFile?>(null) }
    val download = rememberSketchDownload(hub)
    val matching = if (query.isBlank()) sketches else sketches.filter { sketchMatches(it.name, query) }
    val few = shownRows(matching.size, all || query.isNotBlank(), FOLD)
    if (matching.isEmpty()) Hint("No results")
    CardGrid(matching.take(few), Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)) { s ->
        SketchItem(hub, s, { onOpen(s.name) }) { close ->
            SketchMenu(close, { renaming = s }, { download(s) }) { deleting = s }
        }
    }
    if (few < matching.size) {
        MoreRow("Show ${matching.size - few} more", { all = true }, start = Tokens.listPad)
    }
    renaming?.let { s ->
        TextDialog(
            "Rename sketch",
            sketchTitle(s.name),
            "Rename",
            { rename(hub, s, it, reload) },
            { renaming = null },
            maxLength = 120,
            detail = "The sketch file gets the new name."
        )
    }
    deleting?.let { s ->
        ConfirmDialog(
            "Delete ${sketchTitle(s.name)}?",
            "The sketch file is removed. This cannot be undone.",
            "Delete",
            { hub.deleteSketch(s.name) { if (it) reload() } },
            onDismiss = { deleting = null }
        )
    }
}

private fun rename(hub: Hub, s: SketchFile, to: String, reload: () -> Unit) = when (sketchRename(to)) {
    null -> hub.notify("Not a valid sketch name")
    s.name -> Unit
    else -> hub.renameSketch(s.name, to) { if (it) reload() }
}

@Composable
private fun SketchMenu(close: () -> Unit, onRename: () -> Unit, onDownload: () -> Unit, onDelete: () -> Unit) {
    MenuItem("Rename", "edit", {
        close()
        onRename()
    })
    MenuItem("Download", "desktop-download", {
        close()
        onDownload()
    })
    MenuSeparator()
    MenuItem("Delete", "trash", {
        close()
        onDelete()
    }, danger = true)
}

// Whether the app shows dark, which a sketch starts in too.
@Composable
private fun appIsDark(hub: Hub): Boolean = when (hub.theme.collectAsStateWithLifecycle().value) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
}

// What a tap and a long press on a sketch do, on its card and on the picture over the card.
private class Press(val tap: () -> Unit, val long: () -> Unit)

// A sketch in the list: a tap opens it, a long press opens its menu.
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SketchItem(
    hub: Hub,
    s: SketchFile,
    onOpen: () -> Unit,
    menu: @Composable ColumnScope.(close: () -> Unit) -> Unit
) {
    var more by remember { mutableStateOf(false) }
    val press = Press(onOpen) { more = true }
    val touch = Modifier.combinedClickable(
        role = Role.Button,
        onLongClickLabel = "More",
        onLongClick = press.long,
        onClick = press.tap
    )
    Box(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).then(touch)) {
        Card(
            sketchTitle(s.name),
            meta = agoShort(s.mtime.toLong(), System.currentTimeMillis(), " ago"),
            cover = { SketchThumb(hub, s, press) }
        )
        Menu(more, { more = false }) { menu { more = false } }
    }
}

@Composable
private fun rememberSketchDownload(hub: Hub): (SketchFile) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<SketchFile?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/html")) { uri: Uri? ->
        val file = pending ?: return@rememberLauncherForActivityResult
        pending = null
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val ok = runCatching {
                val f = hub.readFile(file.path)
                check(!f.binary && f.error == null) { f.error ?: "not text" }
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(f.content.toByteArray()) }
                        ?: error("no file")
                }
            }.isSuccess
            hub.notify(if (ok) "Saved ${file.name}" else "Not downloaded")
        }
    }
    return { file ->
        pending = file
        save.launch(file.name)
    }
}

private fun newSketch(hub: Hub) {
    if (hub.readOnly) {
        hub.notify(READ_ONLY_SENT)
        return
    }
    hub.setDraft(hub.pageChat, "/sketch ")
    hub.link.value = DeepLink(chat = hub.pageChat)
}

// The card cover: the sketch at desktop width in a script-free WebView, live only while the card is on screen, so a
// long list keeps a few WebViews. The overlay takes the taps and long presses.
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SketchThumb(hub: Hub, file: SketchFile, press: Press) {
    var seen by remember { mutableStateOf(false) }
    var onScreen by remember { mutableStateOf(false) }
    Box(
        Modifier.fillMaxSize().onGloballyPositioned {
            onScreen = it.boundsInWindow().height > 0f
            if (onScreen) seen = true
        }
    ) {
        if (seen) {
            val (load) = rememberLoad(file.path, file.mtime) { hub.readFile(file.path) }
            val f = load.data
            val dark = appIsDark(hub)
            if (onScreen && f != null && !f.binary && f.error == null && f.content.length <= MAX_SKETCH) {
                SketchFrame(
                    remember(f.content, dark) { sketchPage(f.content, if (dark) "dark" else "light", true) },
                    true,
                    Modifier.fillMaxSize(),
                    thumb = true
                )
            }
        }
        val touch = Modifier.combinedClickable(onLongClick = press.long, onClick = press.tap)
        Box(Modifier.matchParentSize().clearAndSetSemantics {}.then(touch))
    }
}

@Composable
private fun SketchView(hub: Hub, file: SketchFile, ready: Boolean, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    val cwd by hub.store.state.select { st -> shownCwd(st).orEmpty() }
    val (load, reload) = rememberLoad(file.path, hub.pageChat) { hub.readFile(file.path) }
    var desktop by rememberSaveable { mutableStateOf(false) }
    var dark by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val isDark = dark ?: appIsDark(hub)
    Column(Modifier.fillMaxSize()) {
        PageHeader(sketchTitle(file.name), onBack) {
            MoreButton { close ->
                MenuItem("Desktop width", "", {
                    close()
                    desktop = !desktop
                }, checked = desktop)
                MenuItem(if (isDark) "Show in light" else "Show in dark", "", {
                    close()
                    dark = !isDark
                })
                CopyPathItems(file.path, cwd) { close() }
            }
        }
        val f = load.data
        Box(Modifier.fillMaxSize()) {
            when {
                f == null -> LoadState("the sketch", load, reload)
                f.error != null || sketchProblem(f.content.length, f.mtime, f.binary) == "gone" -> SketchProblem(MOVED)
                !ready -> Unit
                else -> SketchPreview(f.content, isDark, desktop)
            }
        }
    }
}

@Composable
internal fun SketchPreview(html: String, dark: Boolean, desktop: Boolean, modifier: Modifier = Modifier.fillMaxSize()) {
    if (html.length > MAX_SKETCH) {
        Box(modifier) { SketchProblem("Too large to show") }
    } else {
        SketchFrame(
            remember(html, dark, desktop) { sketchPage(html, if (dark) "dark" else "light", desktop) },
            desktop,
            modifier
        )
    }
}

@Composable
private fun SketchProblem(hint: String) = EmptyState("Could not show the sketch", hint, small = false)

// Compose lets a view be as tall as its content, and a web view then counts every length in vh of its page as zero.
internal fun WebView.fillFrame() {
    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
}

internal fun WebSettings.asSketch() = object : SketchSettings {
    override var javaScript by this@asSketch::javaScriptEnabled
    override var blockNetwork by this@asSketch::blockNetworkLoads
    override var fileAccess by this@asSketch::allowFileAccess
    override var contentAccess by this@asSketch::allowContentAccess
}

@Composable
internal fun SketchFrame(
    page: String,
    desktop: Boolean,
    modifier: Modifier = Modifier.fillMaxSize(),
    thumb: Boolean = false
) {
    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                fillFrame()
                lockSketch(settings.asSketch())
                visibility = android.view.View.INVISIBLE
                // A card cover is a picture: the card names it, so screen readers skip the page inside.
                if (thumb) importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                    override fun onPageFinished(
                        view: WebView,
                        url: String?
                    ) { view.visibility = android.view.View.VISIBLE }
                }
                // Inside a scrolling sheet a drag scrolls the sketch where the page has room that way, else the sheet.
                var downX = 0f
                var downY = 0f
                setOnTouchListener { v, e ->
                    when (e.actionMasked) {
                        MotionEvent.ACTION_DOWN -> {
                            downX = e.x
                            downY = e.y
                        }
                        MotionEvent.ACTION_MOVE -> {
                            val dx = e.x - downX
                            val dy = e.y - downY
                            val room = if (abs(dy) >= abs(dx)) {
                                v.canScrollVertically(
                                    if (dy < 0) 1 else -1
                                )
                            } else {
                                v.canScrollHorizontally(if (dx < 0) 1 else -1)
                            }
                            if (room) v.parent?.requestDisallowInterceptTouchEvent(true)
                        }
                    }
                    false
                }
            }
        },
        update = { web ->
            val key = desktop to page
            if (web.tag != key) {
                web.tag = key
                web.settings.useWideViewPort = desktop
                web.settings.loadWithOverviewMode = desktop
                web.loadDataWithBaseURL(null, page, "text/html", "utf-8", null)
            }
        },
        onRelease = { it.destroy() },
    )
}
