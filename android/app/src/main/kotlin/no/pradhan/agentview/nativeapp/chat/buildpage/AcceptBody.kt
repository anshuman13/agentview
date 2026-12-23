package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.chat.design.Pin
import no.pradhan.agentview.nativeapp.chat.design.PinMark
import no.pradhan.agentview.nativeapp.chat.design.StateMenu
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.design.stateLabel
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.DesignDifference
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private val EDGE = Modifier.padding(horizontal = Tokens.listPad)

// Screen 8: one built screen against its drawing, what differs and how to try it.
@Composable
internal fun AcceptBody(page: BuildPage, build: EngineBuild, screen: BuildScreen, modifier: Modifier = Modifier) =
    key(build.id, screen.id) {
        val states = statesOf(screen)
        var real by rememberSaveable { mutableStateOf(true) }
        var picked by rememberSaveable { mutableStateOf("") }
        val state = picked.takeIf { it in states } ?: states.firstOrNull() ?: DESIGN_STATES.first()
        Column(modifier.verticalScroll(rememberScrollState()).padding(top = Tokens.sp2, bottom = Tokens.sp8)) {
            Row(
                EDGE.fillMaxWidth().padding(bottom = Tokens.sp4),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Sides(real, { real = it }, Modifier.weight(1f))
                StateMenu(states, state) { picked = it }
            }
            SideShot(page, build, screen, real, state)
            Differences(screen, state) {
                picked = it
                real = true
            }
            build.result?.parts?.firstOrNull { it.id == screen.part }?.tryIt?.let { Section("Try it", it) }
            screen.back?.let { Section("Sent back", it.text.ifEmpty { "With the differences above" }) }
            if (screen.accepted) Section("Your answer", "Good")
            Steps(page, build, screen)
        }
    }

@Composable
private fun Section(title: String, text: String) {
    SectionHeader(title)
    Text(text, EDGE)
}

// The drawing or the real screen.
@Composable
private fun Sides(real: Boolean, onReal: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(Tokens.sp12)
    Row(
        modifier.clip(shape).background(av.groupCard).border(Tokens.hairline, av.border, shape).selectableGroup()
            .padding(Tokens.gapXs)
    ) {
        listOf("Drawing" to false, "Real" to true).forEach { (label, side) ->
            val on = side == real
            Box(
                Modifier.weight(1f).clip(shape).background(if (on) av.selected else av.groupCard)
                    .selectable(on, role = Role.Tab) { onReal(side) }.heightIn(min = Tokens.touch)
                    .padding(horizontal = Tokens.sp4),
                contentAlignment = Alignment.Center
            ) { Text(label, style = Type.callout, color = if (on) av.fg else av.fgMuted) }
        }
    }
}

@Composable
private fun SideShot(page: BuildPage, build: EngineBuild, screen: BuildScreen, real: Boolean, state: String) {
    val shot = if (real) {
        realShot(page.chat, build.id, screen, isDarkApp(page.hub), state)
    } else {
        drawingShot(page.chat, build.id, screen, state)
    }
    if (shot != null) {
        val pins = if (real) pinsOf(screen, state) else emptyList()
        // Each side has its own, so a picture that loads never stands under the other one's name.
        key(shot.key) { PageShot(page, shot, EDGE, pins = pins) }
        return
    }
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Box(
        EDGE.fillMaxWidth().border(Tokens.hairline, av.borderStrong, shape).heightIn(min = Tokens.fileError)
            .padding(Tokens.sp8),
        contentAlignment = Alignment.Center
    ) {
        val what = if (real) "There is no picture of the built screen" else "This screen has no drawing"
        Text(what, style = Type.subheadline, color = av.fgMuted)
    }
}

private fun pinsOf(screen: BuildScreen, state: String) = differencesOf(screen).mapIndexedNotNull { i, one ->
    if (one.state == state) Pin(i + 1, one.x, one.y, one.text) else null
}

// The numbers are those of the pins on the real screen.
@Composable
private fun Differences(screen: BuildScreen, state: String, onShow: (String) -> Unit) = Column {
    SectionHeader("What differs")
    noDifference(screen)?.let { Text(it, EDGE) }
    differencesOf(screen).forEachIndexed { i, one -> Difference(i + 1, one, one.state == state, onShow) }
    screen.compared?.problem?.let { Text("Not all of it was compared: $it", EDGE, color = av.fgMuted) }
}

// One of another state says which.
@Composable
private fun Difference(n: Int, one: DesignDifference, here: Boolean, onShow: (String) -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(onClickLabel = "Show it on the screen") { onShow(one.state) }
        .heightIn(min = Tokens.touch).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    PinMark(n)
    Text(if (here) one.text else "${stateLabel(one.state)}: ${one.text}", Modifier.weight(1f))
}

// Which of the screens this is, with the ones beside it.
@Composable
private fun Steps(page: BuildPage, build: EngineBuild, screen: BuildScreen) {
    val asked = askedScreens(build)
    if (asked.size < 2) return
    val at = asked.indexOfFirst { it.id == screen.id }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.sp2, vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconBtn("chevron-left", "Previous screen", { page.lookAt(asked[at - 1].id) }, enabled = at > 0)
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            asked.forEachIndexed { i, _ ->
                Box(Modifier.size(Tokens.dot).clip(CircleShape).background(if (i == at) av.fg else av.borderStrong))
            }
        }
        IconBtn(
            "chevron-right",
            "Next screen",
            { page.lookAt(asked[at + 1].id) },
            enabled = at in 0 until asked.lastIndex
        )
    }
}

@Composable
internal fun AcceptBar(page: BuildPage, build: EngineBuild, screen: BuildScreen) = key(build.id, screen.id) {
    var writing by rememberSaveable { mutableStateOf(false) }
    var note by rememberSaveable { mutableStateOf("") }
    // After an answer the buttons stay off until the build is read again with it.
    var sending by remember(build) { mutableStateOf(false) }
    val enabled = !page.hub.readOnly && !sending && screen.back == null
    val answer = { act: JsonObject ->
        sending = true
        page.tellBuild(act) { taken ->
            if (taken) {
                writing = false
                page.lookAt(nextWaiting(page.build ?: build, screen.id).orEmpty())
            } else {
                sending = false
            }
        }
    }
    PageBar(page) {
        Button("Send back", { writing = true }, Modifier.weight(1f), enabled = enabled, fill = true)
        Button(
            "Good",
            { answer(BuildActs.good(screen.id)) },
            Modifier.weight(1f),
            variant = ButtonVariant.Filled,
            enabled = enabled && !screen.accepted,
            fill = true
        )
    }
    if (writing) {
        SendBack(screen, note, { note = it }, enabled, { answer(BuildActs.sendBack(screen.id, note.trim())) }) {
            writing = false
        }
    }
}

// Asks what is wrong. The note stays when the sheet closes or the build refuses it.
@Composable
private fun SendBack(
    screen: BuildScreen,
    note: String,
    onNote: (String) -> Unit,
    enabled: Boolean,
    onSend: () -> Unit,
    onDismiss: () -> Unit
) = Sheet(onDismiss, "Send back ${screen.name}", full = false) {
    val needed = differencesOf(screen).isEmpty()
    Column(Modifier.padding(horizontal = Tokens.sp4), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        Text(
            if (needed) "Say what to change on this screen" else "The numbered differences go along",
            style = Type.footnote,
            color = av.fgMuted
        )
        TextField(note, onNote, Modifier.fillMaxWidth(), placeholder = "What is wrong?", minLines = 2)
        Button(
            "Send back",
            onSend,
            Modifier.fillMaxWidth(),
            variant = ButtonVariant.Filled,
            enabled = enabled && (!needed || note.isNotBlank()),
            fill = true
        )
    }
}
