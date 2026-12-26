package no.pradhan.agentview.nativeapp.codex.board

import android.graphics.Bitmap
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuEntries
import io.github.anshuman13.tilework.MenuEntry
import io.github.anshuman13.tilework.MoreButton
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.aboveSnacks
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.showDesignOf
import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.chat.design.DesignDoc
import no.pradhan.agentview.nativeapp.chat.design.FrameLook
import no.pradhan.agentview.nativeapp.chat.design.NoteBook
import no.pradhan.agentview.nativeapp.chat.design.PHONE_TALL
import no.pradhan.agentview.nativeapp.chat.design.PHONE_WIDE
import no.pradhan.agentview.nativeapp.chat.design.Pins
import no.pradhan.agentview.nativeapp.chat.design.WebFrame
import no.pradhan.agentview.nativeapp.chat.design.designHtml
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.transcript.decodeSampled
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.SKETCH_WIDE
import no.pradhan.agentview.nativeapp.workspace.widePage

private const val IMAGE_PX = 1080
private const val PHONE_APP = "phone"

// The frame around a sketch or an image, also around a sketch in a chat.
@Composable
internal fun Modifier.figure(): Modifier {
    val shape = RoundedCornerShape(Tokens.radiusSheet)
    return padding(vertical = Tokens.sp8).fillMaxWidth().clip(shape).background(palette.groupCard)
        .border(Tokens.hairline, palette.borderCard, shape)
}

// A sketch in the description, link i of its text: its top in a square, as it is in the newest version.
@Composable
internal fun SketchFigure(work: TaskWork, i: Int, part: TextPart.Sketch) = Column(Modifier.figure()) {
    SketchBar(work, i, part) {
        if (work.sketches[part.key].shown != null) {
            IconBtn("screen-full", "Larger", { work.larger = part.key }, iconSize = Tokens.iconSm)
        }
    }
    Divider()
    Box(Modifier.fillMaxWidth().aspectRatio(1f).clipToBounds(), contentAlignment = Alignment.Center) {
        SketchStage(work, part.key)
    }
    ChangeBox(work, part.key, rememberSketchNotes(work, part.key))
}

// One sketch over the whole page. A pinch zooms it, a drag moves it and a tap pins a note.
@Composable
internal fun LargerSketch(work: TaskWork, key: SketchKey) {
    val i = work.text.slots.indexOfFirst { ((it as? Slot.Link)?.part as? TextPart.Sketch)?.key == key }
    val part = (work.text.slots.getOrNull(i) as? Slot.Link)?.part as? TextPart.Sketch ?: return
    val book = rememberSketchNotes(work, key)
    Column(Modifier.fillMaxSize().background(palette.bg).clickable(indication = null, interactionSource = null) {}) {
        SketchBar(work, i, part) {
            IconBtn("screen-normal", "Smaller", { work.larger = null }, iconSize = Tokens.iconSm)
        }
        Divider()
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            SketchStage(work, key, book)
        }
        ChangeBox(work, key, book, Modifier.aboveSnacks(work.hub.shell.snackFloor))
    }
}

// The name, the version, a button and the menu.
@Composable
private fun SketchBar(work: TaskWork, i: Int, part: TextPart.Sketch, button: @Composable RowScope.() -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.touch).padding(start = Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    val state = work.sketches[part.key]
    val shown = state.shown
    TileworkIcon("panels", null, Tokens.iconSm, tint = palette.fgMuted)
    Row(Modifier.weight(1f).padding(start = Tokens.sp4), verticalAlignment = Alignment.CenterVertically) {
        OneLine(
            shown?.sketch?.name?.ifEmpty { null } ?: part.name.ifEmpty { part.screen },
            Modifier.weight(1f, fill = false),
            style = Type.callout,
            color = palette.fg
        )
        if (shown != null) VersionPick(work, part.key, state, shown)
    }
    button()
    val entries = entriesOf(work, i, part.key, shown)
    if (entries.isNotEmpty()) MoreButton(icon = "ellipsis") { close -> MenuEntries(entries, close) }
}

@Composable
private fun VersionPick(work: TaskWork, key: SketchKey, state: SketchState, shown: Shown) {
    var open by remember { mutableStateOf(false) }
    val now = shown.version.version
    // While a version is drawn that one becomes the newest.
    val older = now != state.versions.first() && state.drawing?.failed != false
    val newest = { work.makeNewest(key, now) }.takeIf { older && work.refines }
    Row(
        Modifier.heightIn(min = Tokens.touch).clickable(role = Role.Button, onClickLabel = "Choose a version") {
            open = true
        }.padding(horizontal = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text("Version $now", style = Type.subheadline, color = palette.fgMuted)
        TileworkIcon("chevron-down", null, Tokens.size2xs, tint = palette.fgMuted)
    }
    if (open) VersionSheet(state.versions, now, state::pick, { open = false }, newest)
}

private fun entriesOf(work: TaskWork, i: Int, key: SketchKey, shown: Shown?): List<MenuEntry> {
    val chat = shown?.sketch?.chat
    val open = chat?.let { id -> MenuEntry("Open in Design", "comment-discussion") { work.hub.showDesignOf(id) } }
    if (work.readOnly) return listOfNotNull(open)
    return listOfNotNull(
        open,
        MenuEntry("Replace", "refresh") { work.linking = Linking(key) },
        MenuEntry("Remove from the task", "remove") { work.remove(i) }
    )
}

// The page itself, or what stands there without one. With a book it takes a pinch, a drag and a tap for a note; else
// the page around it scrolls.
@Composable
private fun SketchStage(work: TaskWork, key: SketchKey, book: NoteBook? = null) {
    val state = work.sketches[key]
    val shown = state.shown
    when (val got = state.got) {
        Got.Wait -> Loading("Loading the sketch")
        is Got.Failed -> ErrorState("Could not load the sketch", small = true, raw = got.why, onRetry = state::again)
        else -> if (shown == null) NoVersion(work, key, state.drawing) else SketchPage(work, shown, book)
    }
}

@Composable
private fun NoVersion(work: TaskWork, key: SketchKey, drawing: SketchDrawing?) = when (drawing?.failed) {
    null -> SketchGone(work, key)
    false -> Loading("Drawing version ${drawing.version}")
    true -> EmptyState("No version yet")
}

@Composable
private fun SketchGone(work: TaskWork, key: SketchKey) = EmptyState(
    "This sketch is gone",
    action = if (work.readOnly) {
        null
    } else {
        { Button("Link another", { work.linking = Linking(key) }, size = ButtonSize.Sm) }
    }
)

@Composable
private fun SketchPage(work: TaskWork, shown: Shown, book: NoteBook?) {
    val (s, v) = shown.sketch to shown.version
    val name = "${s.slug}/${s.screen}/${v.version}"
    val (load, reload) = rememberLoad(name, v.at) { work.sketches.page(shown) }
    val html = load.data
    when {
        html != null -> {
            val look = remember(name) { FrameLook() }
            val doc = rememberSketchDoc(name, html, s.app == PHONE_APP, isDarkApp(work.hub))
            // A phone page has the shape of a phone: whole when larger, and with its foot below the edge of the square.
            val phone = Modifier.aspectRatio(PHONE_WIDE / PHONE_TALL)
            val place = when {
                s.app != PHONE_APP -> Modifier.fillMaxSize()
                book != null -> phone
                else -> Modifier.wrapContentHeight(Alignment.Top, unbounded = true).fillMaxWidth().then(phone)
            }
            Box(place) {
                WebFrame.Show(doc, look, book?.let { it::tap }, Modifier.fillMaxSize())
                if (book != null) Pins(book.pins, look, Modifier.matchParentSize())
            }
        }
        load.error.isEmpty() -> Loading("Loading the sketch")
        else -> ErrorState("Could not load the sketch", small = true, raw = load.error, onRetry = reload)
    }
}

@Composable
internal fun rememberSketchDoc(name: String, html: String, phone: Boolean, dark: Boolean): DesignDoc =
    remember(name, html, phone, dark) {
        val width = if (phone) PHONE_WIDE else SKETCH_WIDE
        val state = DESIGN_STATES.first()
        DesignDoc(name, designHtml(widePage(html, if (dark) "dark" else "light", width), state), state, dark, width)
    }

private suspend fun TaskWork.image(path: String): Bitmap {
    val bytes = api.image(card.orEmpty(), path).getOrThrow()
    return withContext(Dispatchers.Default) { decodeSampled(bytes, IMAGE_PX) }
        ?: throw ApiError("The image could not be read")
}

// An image as wide as the text. A long press opens its menu.
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ImageFigure(work: TaskWork, i: Int, part: TextPart.Image) {
    val (load, reload) = rememberLoad(part.path) { work.image(part.path) }
    var more by remember { mutableStateOf(false) }
    val hold = Modifier.combinedClickable(
        enabled = !work.readOnly,
        onLongClickLabel = "More",
        onLongClick = { more = true },
        onClick = {}
    )
    Box(Modifier.figure().then(hold)) {
        val picture = load.data
        when {
            picture != null -> Image(
                picture.asImageBitmap(),
                part.name,
                Modifier.fillMaxWidth().aspectRatio(picture.width.toFloat() / picture.height),
                contentScale = ContentScale.FillWidth
            )
            load.error.isEmpty() -> Loading("Loading the image")
            else -> ErrorState("Could not load ${part.name}", small = true, raw = load.error, onRetry = reload)
        }
        Menu(more, { more = false }) {
            MenuEntries(listOf(MenuEntry("Remove from the task", "remove") { work.remove(i) }), { more = false })
        }
    }
}
