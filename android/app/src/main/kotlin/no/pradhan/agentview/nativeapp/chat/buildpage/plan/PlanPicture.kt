package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.PageShot
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.Shot
import no.pradhan.agentview.nativeapp.chat.buildpage.TalkBar
import no.pradhan.agentview.nativeapp.chat.buildpage.WriteBar
import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.chat.design.Pin
import no.pradhan.agentview.nativeapp.chat.design.Spot
import no.pradhan.agentview.nativeapp.chat.design.StateMenu
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural

// The states a drawing can be shown in.
internal fun Drawn.states(): List<String> =
    if (shot.isDrawing) screen.versions.firstOrNull { it.version == screen.version }?.states.orEmpty() else emptyList()

// One picture, large, with a choice of screen and state and spots to point at.
@Composable
internal fun PlanPictureBody(page: BuildPage, plan: BuildPlan, id: String, modifier: Modifier = Modifier) {
    val all = remember(page.chat, plan) { drawnScreens(page.chat, plan) }
    val part = partOfScreen(plan, id)
    val drawn = all.firstOrNull { it.screen.id == id }
    LaunchedEffect(plan) { page.notes.settle() }
    DisposableEffect(part?.id) { onDispose { page.notes.keep() } }
    if (part == null || drawn == null) return PageText("This screen has no picture")
    val states = drawn.states()
    var picked by rememberSaveable(id) { mutableStateOf(states.firstOrNull() ?: DESIGN_STATES.first()) }
    val state = picked.takeIf { it in states } ?: drawn.shot.state
    Column(modifier) {
        if (all.size > 1 || states.size > 1) {
            ChipRow {
                ScreenMenu(all.map { it.choice() }, id) { page.swap(Body.Picture, it) }
                StateMenu(states, state) { picked = it }
            }
        }
        key(id) { Shown(page, plan, part, drawn, state, Modifier.weight(1f)) }
    }
}

@Composable
private fun Shown(
    page: BuildPage,
    plan: BuildPlan,
    part: PlanPart,
    drawn: Drawn,
    state: String,
    modifier: Modifier = Modifier
) =
    Column(modifier.verticalScroll(rememberScrollState())) {
        val canPoint = drawn.shot.isDrawing && !page.hub.readOnly && !plan.started
        // Without notes a tap still steps through the drawing.
        val point = { spot: Spot -> if (canPoint) page.notes.tap(part, drawn.screen, state, spot) }
        Hairline()
        LargeShot(page, drawn.shot.copy(state = state), page.notes.pins(drawn.screen, state), point)
        Hairline()
        if (!drawn.shot.isDrawing) {
            PageText(TODAY, Type.footnote, av.fgMuted)
            if (drawn.screen.why.isNotEmpty()) PageText(drawn.screen.why)
        }
    }

private const val TODAY = "The screen as it is today"

// A screen of the desktop is wider than the phone, and a swipe shows the rest of it.
@Composable
internal fun LargeShot(page: BuildPage, shot: Shot, pins: List<Pin>, onSpot: (Spot) -> Unit) =
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        val phone = shot.phone
        val wide = if (phone) minOf(maxWidth, Tokens.fieldW + Tokens.touch * 2) else maxOf(maxWidth, Tokens.pageMax)
        Box(if (phone) Modifier else Modifier.horizontalScroll(rememberScrollState())) {
            PageShot(
                page,
                shot,
                Modifier.width(wide),
                whole = true,
                edge = false,
                pins = pins,
                onSpot = onSpot
            )
        }
    }

internal class ScreenChoice(val id: String, val name: String, val phone: Boolean)

private fun Drawn.choice() = ScreenChoice(screen.id, screen.name, shot.phone)

@Composable
internal fun ScreenMenu(all: List<ScreenChoice>, shown: String, onPick: (String) -> Unit) {
    if (all.size < 2) return
    var open by remember { mutableStateOf(false) }
    Box {
        Chip(
            all.firstOrNull { it.id == shown }?.name.orEmpty(),
            { open = true },
            trailingIcon = "chevron-down",
            trailingLabel = "Choose a screen"
        )
        Menu(open, { open = false }) {
            all.forEach { d ->
                MenuItem(d.name, if (d.phone) "device-mobile" else "device-desktop", {
                    open = false
                    onPick(d.id)
                }, checked = d.id == shown)
            }
        }
    }
}

// What you write goes to the chat, with the spots you pointed at.
@Composable
internal fun PlanPictureBar(page: BuildPage, plan: BuildPlan, part: PlanPart) {
    if (plan.started) return TalkBar(page)
    val notes = page.notes
    val spot = notes.writingOn(part)
    val unsent = notes.unsent(part)
    Column {
        AboveBuild(page, plan)
        if (spot != null) SpotLine(spot, notes::drop)
        val hint = when {
            spot != null -> "What should change at ${spot.n}?"
            unsent > 0 -> "Send ${plural(unsent, "note")}, or add to it"
            else -> ""
        }
        WriteBar(
            page,
            part.id,
            hint,
            alone = spot == null && unsent > 0,
            typed = notes.typedOn(part),
            trailing = { if (spot == null) BuildAll(page, plan) }
        ) { text, done -> notes.send(part, text, done) }
    }
}

// Which spot the box is about, with a way out.
@Composable
private fun SpotLine(spot: SpotNote, onDrop: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    val at = if (spot.under.isEmpty()) "Note ${spot.n}" else "Note ${spot.n} on \u201c${spot.under}\u201d"
    OneLine(at, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
    IconBtn("close", "Remove this note", onDrop)
}
