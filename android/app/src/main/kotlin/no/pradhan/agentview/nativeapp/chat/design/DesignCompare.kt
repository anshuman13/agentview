package no.pradhan.agentview.nativeapp.chat.design

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.designFile
import no.pradhan.agentview.nativeapp.chat.transcript.decodeSampled
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.DesignDifference
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.acceptAct
import no.pradhan.agentview.nativeapp.net.backAct
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad

private const val PICTURE_PX = 1280
private const val PHONE_TALL = 844f
private const val DESKTOP_TALL = 800f

private fun shapeOf(s: DesignScreen) =
    if (s.app == "phone") PHONE_WIDE / PHONE_TALL else pageWidth(s) / DESKTOP_TALL

// Compare: per screen the approved version with the built picture under it, and your answer.
@Composable
internal fun DesignCompare(
    hub: Hub,
    facts: DesignFacts,
    pick: Pick?,
    onPick: (Pick?) -> Unit,
    modifier: Modifier = Modifier
) {
    val d = facts.design
    val screen = comparedScreen(d, pick)
    Column(modifier) {
        if (screen == null) {
            EmptyState("This build has no screens to compare")
        } else {
            if (d.screens.size > 1) {
                val items = d.screens.map { TabItem(it.id, if (it.accepted) "\u2713 ${it.name}" else it.name) }
                Tabs(items, screen.id, { onPick(Pick(it)) })
            }
            ComparedScreen(hub, facts, screen)
            CompareFoot(hub, facts, screen) { onPick(null) }
        }
    }
}

@Composable
private fun ColumnScope.ComparedScreen(hub: Hub, facts: DesignFacts, screen: DesignScreen) {
    val states = builtStates(screen)
    var picked by rememberSaveable(screen.id) { mutableStateOf<String?>(null) }
    val state = picked?.takeIf { it in states } ?: states.firstOrNull() ?: DESIGN_STATES.first()
    Column(
        Modifier.weight(1f).verticalScroll(rememberScrollState())
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(designedLabel(screen), Modifier.weight(1f), style = Type.callout)
            StateMenu(states, state) { picked = it }
        }
        Designed(hub, facts, screen, state)
        Text("Built", Modifier.padding(top = Tokens.sp4), style = Type.callout)
        Built(hub, facts, screen, state)
        screen.built?.differences.orEmpty().forEachIndexed { i, one ->
            Difference(i + 1, one, one.state == state) { picked = one.state }
        }
        screen.back?.let {
            Text("Sent back: ${it.text.ifEmpty { "the differences above" }}", style = Type.subheadline)
        }
    }
}

// Above the built picture: the approved version, the screen from before the build, or why there is neither.
@Composable
private fun Designed(hub: Hub, facts: DesignFacts, screen: DesignScreen, state: String) {
    val version = approvedVersion(screen)
    val before = pictureOf(screen.beforeBuild, screen.beforeBuild.firstOrNull()?.state.orEmpty(), isDarkApp(hub))
    when {
        version?.problem != null -> Reason(version.problem)
        version != null -> VersionFrame(
            hub,
            facts,
            OnShow(screen, version, shownState(version, state)),
            Modifier.fillMaxWidth().aspectRatio(shapeOf(screen))
        )
        before != null -> Picture(hub, facts, before.file, shapeOf(screen), "${screen.name} before the build")
        else -> Reason(if (screen.undesigned) "This screen was built without a design" else "There is no picture of it")
    }
}

@Composable
private fun Built(hub: Hub, facts: DesignFacts, screen: DesignScreen, state: String) {
    val picture = pictureOf(screen.built?.pictures.orEmpty(), state, isDarkApp(hub))
    if (picture == null) {
        Reason(missingPicture(screen.built))
        return
    }
    val pins = screen.built?.differences.orEmpty().mapIndexedNotNull { i, one ->
        Pin(i + 1, one.x, one.y, one.text).takeIf { one.state == state }
    }
    Picture(hub, facts, picture.file, shapeOf(screen), "${screen.name}, built", pins)
}

@Composable
private fun Reason(text: String) {
    val shape = RoundedCornerShape(Tokens.radius)
    Box(
        Modifier.fillMaxWidth().clip(shape).border(Tokens.hairline, av.borderStrong, shape)
            .heightIn(min = Tokens.fileError).padding(Tokens.sp8),
        contentAlignment = Alignment.Center
    ) { Text(text, style = Type.subheadline, color = av.fgMuted) }
}

@Composable
private fun Picture(
    hub: Hub,
    facts: DesignFacts,
    file: String,
    shape: Float,
    label: String,
    pins: List<Pin> = emptyList()
) {
    // `at` too: a screen that went back is built and photographed again under the same name.
    val (load, reload) = rememberLoad(facts.chat, facts.run.id, file, facts.design.at) {
        val bytes = hub.designFile(facts.chat, file)
        withContext(Dispatchers.Default) { decodeSampled(bytes, PICTURE_PX) }
            ?: throw ApiError("The picture could not be read")
    }
    val corners = RoundedCornerShape(Tokens.radius)
    Box(Modifier.fillMaxWidth().clip(corners).border(Tokens.hairline, av.borderStrong, corners)) {
        val picture = load.data
        when {
            picture != null -> PinnedPicture(picture, label, pins)
            load.error.isEmpty() -> Box(Modifier.fillMaxWidth().aspectRatio(shape)) { Loading("Loading the picture") }
            else -> EmptyState("Picture not loaded: ${load.error}", action = {
                Button("Retry", reload, size = ButtonSize.Sm)
            })
        }
    }
}

@Composable
private fun PinnedPicture(picture: Bitmap, label: String, pins: List<Pin>) = Box {
    val look = remember(picture) { FrameLook() }
    Image(
        picture.asImageBitmap(),
        label,
        Modifier.fillMaxWidth().aspectRatio(picture.width.toFloat() / picture.height)
            .onSizeChanged { look.box = FrameBox(width = it.width.toFloat(), height = it.height.toFloat()) },
        contentScale = ContentScale.FillBounds
    )
    Pins(pins, look, Modifier.matchParentSize())
}

// One of another state says which, and a tap shows it there.
@Composable
private fun Difference(n: Int, one: DesignDifference, shown: Boolean, onShow: () -> Unit) = Row(
    Modifier.fillMaxWidth()
        .clickable(enabled = !shown, onClickLabel = "Show ${stateLabel(one.state)}", onClick = onShow)
        .padding(vertical = Tokens.sp2),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    PinMark(n)
    Text(
        if (shown) one.text else "${stateLabel(one.state)}: ${one.text}",
        style = Type.subheadline,
        color = if (shown) av.fg else av.fgMuted
    )
}

@Composable
private fun CompareFoot(hub: Hub, facts: DesignFacts, screen: DesignScreen, onDone: () -> Unit) {
    Column(
        Modifier.aboveSnacks(hub.shell.snackFloor).fillMaxWidth().padding(bottom = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Hairline()
        if (compareStopped(facts.run)) Stuck(hub, facts)
        Text(
            compareFoot(facts.design, screen),
            Modifier.padding(horizontal = Tokens.listPad),
            style = Type.footnote,
            color = av.fgMuted
        )
        if (takesLook(screen, facts.run, facts.running)) CompareAnswer(hub, facts, screen, onDone)
    }
}

@Composable
private fun CompareAnswer(hub: Hub, facts: DesignFacts, screen: DesignScreen, onDone: () -> Unit) {
    var writing by rememberSaveable(screen.id) { mutableStateOf(false) }
    var sending by remember(screen.id, facts.design.at) { mutableStateOf(false) }
    val enabled = !hub.readOnly && !sending
    val answer = { act: JsonObject ->
        sending = true
        hub.answer(facts, act) { ok -> if (ok) onDone() else sending = false }
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Button("Send back", { writing = true }, Modifier.weight(1f), enabled = enabled, fill = true)
        Button(
            "Looks right",
            { answer(acceptAct(screen.id)) },
            Modifier.weight(1f),
            variant = ButtonVariant.Filled,
            enabled = enabled,
            fill = true
        )
    }
    if (writing) SendBackSheet(screen, { answer(backAct(screen.id, it)) }) { writing = false }
}

@Composable
private fun SendBackSheet(screen: DesignScreen, onSend: (String) -> Unit, onDismiss: () -> Unit) {
    var text by rememberSaveable { mutableStateOf(screen.back?.text.orEmpty()) }
    val needs = needsNote(screen)
    Sheet(onDismiss, "Send back ${screen.name}", full = false) {
        Column(Modifier.padding(horizontal = Tokens.sp4), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
            Text(
                if (needs) "Say what to change on this screen" else "The numbered differences go along",
                style = Type.footnote,
                color = av.fgMuted
            )
            TextField(
                text,
                { text = it },
                Modifier.fillMaxWidth(),
                placeholder = "What should change here?",
                minLines = 2
            )
            Button(
                "Send back",
                {
                    onSend(text.trim())
                    onDismiss()
                },
                Modifier.fillMaxWidth(),
                variant = ButtonVariant.Filled,
                enabled = !needs || text.isNotBlank(),
                fill = true
            )
        }
    }
}
