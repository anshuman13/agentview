package no.pradhan.agentview.nativeapp.chat.buildpage

import android.graphics.Bitmap
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.Constraints
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildFile
import no.pradhan.agentview.nativeapp.app.hub.planFile
import no.pradhan.agentview.nativeapp.chat.design.DesignDoc
import no.pradhan.agentview.nativeapp.chat.design.FrameBox
import no.pradhan.agentview.nativeapp.chat.design.FrameLook
import no.pradhan.agentview.nativeapp.chat.design.PHONE_TALL
import no.pradhan.agentview.nativeapp.chat.design.PHONE_WIDE
import no.pradhan.agentview.nativeapp.chat.design.Pin
import no.pradhan.agentview.nativeapp.chat.design.Pins
import no.pradhan.agentview.nativeapp.chat.design.Spot
import no.pradhan.agentview.nativeapp.chat.design.WebFrame
import no.pradhan.agentview.nativeapp.chat.design.designHtml
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.transcript.decodeSampled
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.SKETCH_WIDE
import no.pradhan.agentview.nativeapp.workspace.widePage
import kotlin.math.roundToInt

private const val PICTURE_PX = 1280
private const val KEPT_PICTURES = 12
private const val DESKTOP_TALL = 800f

// What a shot has loaded: the HTML of a drawing, or a picture.
private class ShotData(val html: String?, val picture: Bitmap?)

// Scrolling through the parts shows the same few again and again.
private val kept = LruCache<String, ShotData>(KEPT_PICTURES)

private suspend fun Hub.loadShot(shot: Shot): ShotData {
    kept[shot.key]?.let { return it }
    val bytes = when (shot.from) {
        ShotFrom.Plan -> planFile(shot.chat, shot.owner, shot.file)
        ShotFrom.Build -> buildFile(shot.chat, shot.owner, shot.file)
    }
    val data = if (shot.isDrawing) {
        ShotData(bytes.decodeToString(), null)
    } else {
        val picture = withContext(Dispatchers.Default) { decodeSampled(bytes, PICTURE_PX) }
        ShotData(null, picture ?: throw ApiError("The picture could not be read"))
    }
    kept.put(shot.key, data)
    return data
}

// A drawing or a real picture of a screen, as wide as it may be. pins stand on it, and onSpot gets a tapped spot of a
// drawing. small: a thumbnail, which says nothing while it loads or when it fails. whole: a drawing that is
// taller than a screen shows all of it. edge: off where the box around it, which cuts it, has one.
@Composable
internal fun PageShot(
    page: BuildPage,
    shot: Shot,
    modifier: Modifier = Modifier,
    small: Boolean = false,
    whole: Boolean = false,
    edge: Boolean = true,
    pins: List<Pin> = emptyList(),
    onSpot: ((Spot) -> Unit)? = null
) {
    val (load, reload) = rememberLoad(shot.key) { page.hub.loadShot(shot) }
    val shape = RoundedCornerShape(if (small) Tokens.radius else Tokens.radiusLg)
    Box(
        modifier.fillMaxWidth().clip(shape)
            .then(if (edge) Modifier.border(Tokens.hairline, av.borderCard, shape) else Modifier),
        contentAlignment = Alignment.Center
    ) {
        val data = load.data
        val picture = data?.picture
        when {
            picture != null -> Picture(picture, shot.label, pins)
            data?.html != null -> Drawing(shot, data.html, isDarkApp(page.hub), whole, small, pins, onSpot)
            else -> Box(Modifier.fillMaxWidth().aspectRatio(shapeOf(shot)), contentAlignment = Alignment.Center) {
                when {
                    small -> Unit
                    load.error.isEmpty() -> Loading("Loading the picture")
                    else -> FailedState("Could not load the picture", reload, details = load.error, small = true)
                }
            }
        }
    }
}

internal const val DESKTOP_SHAPE = SKETCH_WIDE / DESKTOP_TALL

private fun shapeOf(shot: Shot) = if (shot.phone) PHONE_WIDE / PHONE_TALL else DESKTOP_SHAPE

// A web view shows a page at a quarter of its size at the least, so a thumbnail is drawn this wide and then scaled.
private val DRAWN_WIDE = Tokens.pageMax / 2

private fun drawnSize(small: Boolean) = if (small) Modifier.shrunk() else Modifier.fillMaxSize()

internal fun Modifier.shrunk() = layout { drawing, box ->
    val scale = box.maxWidth / DRAWN_WIDE.toPx()
    val placed = drawing.measure(Constraints.fixed(DRAWN_WIDE.roundToPx(), (box.maxHeight / scale).roundToInt()))
    layout(box.maxWidth, box.maxHeight) {
        placed.placeWithLayer(0, 0) {
            scaleX = scale
            scaleY = scale
            transformOrigin = TransformOrigin(0f, 0f)
        }
    }
}

// How many frames tall a whole drawing may be, and how much taller than its frame it is before that counts.
private const val MOST_FRAMES = 4f
private const val TALLER = 1.02f

@Composable
private fun Drawing(
    shot: Shot,
    html: String,
    dark: Boolean,
    whole: Boolean,
    small: Boolean,
    pins: List<Pin>,
    onSpot: ((Spot) -> Unit)?
) {
    val doc = remember(shot, html, dark) {
        val width = if (shot.phone) PHONE_WIDE else SKETCH_WIDE
        val page = designHtml(widePage(html, if (dark) "dark" else "light", width), shot.state)
        DesignDoc(shot.key, page, shot.state, dark, width)
    }
    val look = remember(shot.key) { FrameLook() }
    val frame = shapeOf(shot)
    var shape by remember(shot.key) { mutableFloatStateOf(frame) }
    // Grows once: a page as tall as its frame would grow with it for ever.
    LaunchedEffect(look.box, whole) {
        val box = look.box
        val tall = if (box.width > 0f) box.height * frame / box.width else 0f
        if (whole && shape == frame && tall > TALLER) shape = frame / tall.coerceAtMost(MOST_FRAMES)
    }
    Box(Modifier.fillMaxWidth().aspectRatio(shape)) {
        WebFrame.Show(doc, look, onSpot, drawnSize(small))
        PinsOver(pins, look)
    }
}

@Composable
private fun Picture(picture: Bitmap, label: String, pins: List<Pin>) = Box {
    val look = remember(picture) { FrameLook() }
    Image(
        picture.asImageBitmap(),
        label,
        Modifier.fillMaxWidth().aspectRatio(picture.width.toFloat() / picture.height)
            .onSizeChanged { look.box = FrameBox(width = it.width.toFloat(), height = it.height.toFloat()) },
        contentScale = ContentScale.FillBounds
    )
    PinsOver(pins, look)
}

@Composable
private fun BoxScope.PinsOver(pins: List<Pin>, look: FrameLook) {
    if (pins.isNotEmpty()) Pins(pins, look, Modifier.matchParentSize())
}
