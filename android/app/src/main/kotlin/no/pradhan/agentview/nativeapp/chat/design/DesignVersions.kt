package no.pradhan.agentview.nativeapp.chat.design

import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.designFile
import no.pradhan.agentview.nativeapp.app.hub.resumeBuild
import no.pradhan.agentview.nativeapp.app.hub.stopTurn
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.showAct
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.SKETCH_WIDE
import no.pradhan.agentview.nativeapp.workspace.widePage

internal const val PHONE_WIDE = 390
internal const val PHONE_TALL = 844f

internal fun pageWidth(s: DesignScreen) = if (s.app == "phone") PHONE_WIDE else SKETCH_WIDE

// A version on show, in one of its states.
@Immutable
internal class OnShow(val screen: DesignScreen, val version: DesignVersion, val state: String)

// The versions of the screens: one on show, with its state, its pins, Approve and the box.
@Composable
internal fun DesignVersions(
    hub: Hub,
    facts: DesignFacts,
    body: DesignBody,
    pick: Pick?,
    onPick: (Pick) -> Unit,
    modifier: Modifier = Modifier
) {
    val screen = pickedScreen(facts.design, pick)
    // The next message goes to the version on show, so the server learns what you look at.
    val look = { p: Pick ->
        onPick(p)
        hub.tellShown(facts, p)
    }
    Column(modifier) {
        if (screen == null) {
            EmptyState("This build has no design to show")
        } else {
            ScreenTabs(facts, screen, look)
            val note = turnNote(facts.design, facts.building, pick)
            val goOn = { nextScreen(facts.design, facts.building, screen.id)?.let { onPick(Pick(it.id)) } ?: Unit }
            ScreenBody(hub, facts, screen, body, note, goOn) { look(Pick(screen.id, it)) }
        }
    }
}

private fun Hub.tellShown(facts: DesignFacts, pick: Pick) {
    val screen = pickedScreen(facts.design, pick)
    val version = screen?.let { pickedVersion(facts.design, it, pick) }
    if (readOnly || facts.design.stage() != DesignStage.Design || version == null) return
    answer(facts, showAct(versionAt(screen, version)))
}

@Composable
private fun ColumnScope.ScreenBody(
    hub: Hub,
    facts: DesignFacts,
    screen: DesignScreen,
    body: DesignBody,
    note: String?,
    onApprove: () -> Unit,
    onVersion: (Int) -> Unit
) {
    var picked by rememberSaveable(facts.run.id) { mutableStateOf(DESIGN_STATES.first()) }
    val version = (body as? DesignBody.Version)?.version
    val state = if (version == null) picked else shownState(version, picked)
    val book = rememberNoteBook(hub, facts, screen, version?.version ?: 0, state) { picked = it }
    VersionBar(screen, version, state, onVersion) { picked = it }
    if (note != null) TurnNote(hub, facts, note)
    Box(Modifier.weight(1f).fillMaxWidth()) {
        if (version == null) {
            TurnBody(hub, facts, body)
        } else {
            VersionBody(hub, facts, OnShow(screen, version, state), book, onVersion)
        }
    }
    DesignFoot(hub, facts, screen, version, book, onApprove)
    NoteEditor(book)
}

// The next version is drawn, or its turn did not finish.
@Composable
private fun TurnNote(hub: Hub, facts: DesignFacts, note: String) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(note, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
    if (!facts.building) TryAgain(hub, facts)
}

// A tab per screen, ticked when it is approved.
@Composable
private fun ScreenTabs(facts: DesignFacts, screen: DesignScreen, onLook: (Pick) -> Unit) {
    val designed = facts.design.screens.filter { it.designed }
    if (designed.size < 2) return
    val items = designed.map { TabItem(it.id, if (it.approved == null) it.name else "\u2713 ${it.name}") }
    Tabs(items, screen.id, { id ->
        onLook(Pick(id))
    })
}

@Composable
private fun VersionBar(
    screen: DesignScreen,
    version: DesignVersion?,
    state: String,
    onVersion: (Int) -> Unit,
    onState: (String) -> Unit
) {
    if (screen.versions.isEmpty()) return
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // The newest is in view.
        Row(
            Modifier.weight(1f).horizontalScroll(rememberScrollState(Int.MAX_VALUE)),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
        ) {
            screen.versions.forEach { v ->
                val tick = if (v.version == screen.approved) " \u2713" else ""
                Chip("v${v.version}$tick", { onVersion(v.version) }, on = v.version == version?.version)
            }
        }
        if (version != null) StateMenu(version.states, state, onState)
    }
}

@Composable
internal fun StateMenu(states: List<String>, state: String, onState: (String) -> Unit) {
    if (states.size < 2) return
    var open by remember { mutableStateOf(false) }
    Box {
        Chip(stateLabel(state), { open = true }, trailingIcon = "chevron-down", trailingLabel = "Choose a state")
        Menu(open, { open = false }) {
            states.forEach { s ->
                MenuItem(stateLabel(s), "eye", {
                    open = false
                    onState(s)
                }, checked = s == state)
            }
        }
    }
}

// What stands in for a version: it is drawn, it was not finished, or there is none.
@Composable
private fun TurnBody(hub: Hub, facts: DesignFacts, body: DesignBody) = when (body) {
    is DesignBody.Drawing -> Column(
        Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Loading("Drawing version ${body.version}")
        Button("Stop", { hub.stopTurn(facts.chat) }, size = ButtonSize.Sm, enabled = !hub.readOnly)
    }
    is DesignBody.Unfinished -> EmptyState(
        "Version ${body.version} is not finished",
        facts.run.why.ifEmpty { null },
        icon = "paintcan",
        small = false,
        action = { TryAgain(hub, facts) }
    )
    else -> EmptyState("No version yet", icon = "paintcan", small = false)
}

@Composable
internal fun TryAgain(hub: Hub, facts: DesignFacts) = Button(
    "Try again",
    { hub.resumeBuild(facts.run) },
    variant = ButtonVariant.Filled,
    size = ButtonSize.Sm,
    enabled = !hub.readOnly
)

@Composable
private fun VersionBody(
    hub: Hub,
    facts: DesignFacts,
    on: OnShow,
    book: NoteBook,
    onVersion: (Int) -> Unit
) {
    val problem = on.version.problem
    if (problem == null) {
        VersionFrame(hub, facts, on, Modifier.fillMaxSize().padding(horizontal = Tokens.sp4), book.pins, book::tap)
        return
    }
    EmptyState(problem, icon = "paintcan", small = false, action = {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            on.screen.versions.filter { it.problem == null }.forEach { v ->
                Button("Show version ${v.version}", { onVersion(v.version) }, size = ButtonSize.Sm)
            }
        }
    })
}

// A version in its frame with the pins on it. Without onSpot it is only looked at.
@Composable
internal fun VersionFrame(
    hub: Hub,
    facts: DesignFacts,
    on: OnShow,
    modifier: Modifier = Modifier,
    pins: List<Pin> = emptyList(),
    onSpot: ((Spot) -> Unit)? = null
) {
    val file = on.version.file
    // A change keeps the version's file name.
    val (load, reload) = rememberLoad(facts.chat, facts.run.id, file, on.version.at) {
        hub.designFile(facts.chat, file).decodeToString()
    }
    val shape = RoundedCornerShape(Tokens.radius)
    Box(modifier.clip(shape).border(Tokens.hairline, av.borderStrong, shape)) {
        val text = load.data
        when {
            text != null -> VersionPage(facts.frame, rememberDoc(text, on, isDarkApp(hub)), pins, onSpot)
            load.error.isEmpty() -> Loading("Loading version ${on.version.version}")
            else -> FailedState("Could not load the design", reload, details = load.error, small = true)
        }
    }
}

@Composable
private fun rememberDoc(text: String, on: OnShow, dark: Boolean): DesignDoc {
    val width = pageWidth(on.screen)
    return remember(text, on.state, dark, width) {
        val html = designHtml(widePage(text, if (dark) "dark" else "light", width), on.state)
        DesignDoc(on.version.file, html, on.state, dark, width)
    }
}

@Composable
private fun BoxScope.VersionPage(frame: DesignFrame, doc: DesignDoc, pins: List<Pin>, onSpot: ((Spot) -> Unit)?) {
    val look = remember(doc.name) { FrameLook() }
    frame.Show(doc, look, onSpot, Modifier.fillMaxSize())
    Pins(pins, look, Modifier.matchParentSize())
}
