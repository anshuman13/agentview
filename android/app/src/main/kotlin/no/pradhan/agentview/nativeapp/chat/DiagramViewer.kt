package no.pradhan.agentview.nativeapp.chat

import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.LocalNotice
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.av

// A diagram full-screen: the server's diagram.html in a WebView, pinch to zoom, in the app theme. The chat stays below, so Back keeps its scroll.
@Composable
fun DiagramViewer(hub: Hub, src: String, onClose: () -> Unit) {
    val origin by hub.origin.collectAsStateWithLifecycle()
    val dark = when (hub.theme.collectAsStateWithLifecycle().value) { "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme() }
    val clip = LocalClipboardManager.current
    val notice = LocalNotice.current
    val summary = remember(src) { diagramSummary(src) }
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(av.bg).systemBarsPadding()) {
            PageHeader("Diagram", onClose, subtitle = { androidx.compose.material3.Text(summary, maxLines = 1) }) {
                IconBtn(
                    "copy",
                    "Copy diagram source",
                    {
                        clip.setText(AnnotatedString(src))
                        notice?.invoke("Diagram copied")
                    }
                )
            }
            DiagramFrame("${origin.trimEnd('/')}/diagram.html", src, dark, Modifier.fillMaxWidth().weight(1f))
        }
    }
}

// Scripts on for Mermaid, link taps ignored like SketchFrame; the source goes in once the page has loaded and again on a theme change.
@Composable
private fun DiagramFrame(url: String, src: String, dark: Boolean, modifier: Modifier) {
    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.setSupportZoom(true)
                settings.builtInZoomControls = true
                settings.displayZoomControls = false
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                val st = FrameState()
                tag = st
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                    override fun onPageFinished(view: WebView, url: String?) {
                        st.loaded = true
                        st.js?.let { view.evaluateJavascript(it, null) }
                    }
                }
                loadUrl(url)
            }
        },
        update = { web ->
            val js = diagramRenderJs(src, dark)
            val st = web.tag as FrameState
            if (st.js != js) {
                st.js = js
                if (st.loaded) web.evaluateJavascript(js, null)
            }
        },
        onRelease = { it.destroy() },
    )
}

private class FrameState(var js: String? = null, var loaded: Boolean = false)
