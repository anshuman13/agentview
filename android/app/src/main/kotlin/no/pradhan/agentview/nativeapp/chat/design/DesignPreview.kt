package no.pradhan.agentview.nativeapp.chat.design

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.viewinterop.AndroidView
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.workspace.asSketch
import no.pradhan.agentview.nativeapp.workspace.fillFrame
import kotlin.math.roundToInt

// A design as a frame shows it. name is the version's file; html already has the policy and the state.
@Immutable
internal data class DesignDoc(
    val name: String,
    val html: String,
    val state: String,
    val dark: Boolean,
    val width: Int
)

// Where the shown page is scrolled to and how large it is, which the pins over it follow.
@Stable
internal class FrameLook {
    var box by mutableStateOf(FrameBox())
}

// What draws the page under the pins. A screen test has its own, since a web view draws nothing there.
internal interface DesignFrame {
    // onSpot is null for a page that is only looked at.
    @Composable
    fun Show(doc: DesignDoc, look: FrameLook, onSpot: ((Spot) -> Unit)?, modifier: Modifier)
}

// The guarded web view. The page has the policy of a sketch, so nothing of it runs or loads, and there is no script
// interface it could reach. Scripts are on only for the app's own call that reads the text under a tap.
internal object WebFrame : DesignFrame {
    @Composable
    override fun Show(doc: DesignDoc, look: FrameLook, onSpot: ((Spot) -> Unit)?, modifier: Modifier) {
        val spot by rememberUpdatedState(onSpot)
        val reach = with(LocalDensity.current) { Tokens.sp12.toPx() }
        Box(modifier) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { context ->
                    DesignWeb(context).apply {
                        guard()
                        onLook = { look.box = it }
                        onTap { x, y -> spot?.let { tell -> find(x, y, reach, tell) } }
                    }
                },
                update = { web ->
                    if (web.tag != doc) {
                        web.tag = doc
                        web.loadDataWithBaseURL(null, doc.html, "text/html", "utf-8", null)
                    }
                },
                onRelease = { it.destroy() }
            )
            // Takes the touches, so the page around it scrolls and not this one.
            if (onSpot == null) Box(Modifier.matchParentSize().pointerInput(Unit) {})
        }
    }
}

private class DesignWeb(context: Context) : WebView(context) {
    var onLook: (FrameBox) -> Unit = {}
    private var told = FrameBox()

    fun look() = FrameBox(
        scrollX.toFloat(),
        scrollY.toFloat(),
        computeHorizontalScrollRange().toFloat(),
        computeVerticalScrollRange().toFloat()
    )

    private fun tell() {
        val now = look()
        if (now == told) return
        told = now
        onLook(now)
    }

    override fun onScrollChanged(l: Int, t: Int, oldl: Int, oldt: Int) {
        super.onScrollChanged(l, t, oldl, oldt)
        tell()
    }

    // The size of the page is known, and changes with a zoom, only once it is drawn.
    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (look() != told) post { tell() }
    }
}

private const val AS_DRAWN = 100

private fun DesignWeb.guard() {
    fillFrame()
    lockDesign(settings.asSketch())
    settings.useWideViewPort = true
    settings.loadWithOverviewMode = true
    settings.setSupportZoom(true)
    settings.builtInZoomControls = true
    settings.displayZoomControls = false
    // As it was drawn, also with large text on the phone.
    settings.textZoom = AS_DRAWN
    visibility = View.INVISIBLE
    // A long press would select text of the page.
    setOnLongClickListener { true }
    webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        override fun onPageFinished(view: WebView, url: String?) {
            view.visibility = View.VISIBLE
        }
    }
}

// The page never gets a tap, only its start and then a cancel: no link opens and no field takes the keyboard. A drag
// scrolls it and a pinch zooms it.
@SuppressLint("ClickableViewAccessibility")
private fun DesignWeb.onTap(tap: (Float, Float) -> Unit) {
    val listener = object : GestureDetector.SimpleOnGestureListener() {
        override fun onSingleTapUp(e: MotionEvent) = true
    }
    val taps = GestureDetector(context, listener)
    // Every tap counts by itself, also a held one.
    taps.setOnDoubleTapListener(null)
    taps.setIsLongpressEnabled(false)
    setOnTouchListener { view, e ->
        val tapped = taps.onTouchEvent(e) && e.actionMasked == MotionEvent.ACTION_UP
        if (tapped) {
            val cancel = MotionEvent.obtain(e).apply { action = MotionEvent.ACTION_CANCEL }
            view.onTouchEvent(cancel)
            cancel.recycle()
            tap(e.x, e.y)
        }
        tapped
    }
}

// The app's own script runs in the page only for this one read. Its answer is text and nothing else.
private fun DesignWeb.find(x: Float, y: Float, reach: Float, tell: (Spot) -> Unit) {
    if (width == 0 || height == 0) return
    val spot = spotAt(look(), x, y, reach) ?: return
    evaluateJavascript(underScript(x / width, y / height)) { tell(spot.copy(under = underText(it))) }
}

internal class Pin(val n: Int, val x: Double, val y: Double, val text: String)

// Numbered pins on their spots of the page below. They take no touches: a tap on one goes to the page's own spot.
@Composable
internal fun Pins(pins: List<Pin>, look: FrameLook, modifier: Modifier = Modifier) {
    val half = with(LocalDensity.current) { Tokens.sizeRow.toPx() } / 2
    Box(modifier.clipToBounds()) {
        pins.forEach { pin ->
            PinMark(
                pin.n,
                Modifier.offset {
                    val at = look.box.place(pin.x, pin.y)
                    IntOffset((at.first - half).roundToInt(), (at.second - half).roundToInt())
                },
                "Note ${pin.n}: ${pin.text}"
            )
        }
    }
}

@Composable
internal fun PinMark(n: Int, modifier: Modifier = Modifier, label: String = "$n") = Box(
    modifier.size(Tokens.sizeRow).clip(CircleShape).background(av.needsYou)
        .clearAndSetSemantics { contentDescription = label },
    contentAlignment = Alignment.Center
) { Text("$n", style = Type.label, color = av.bg) }
