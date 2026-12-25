package no.pradhan.agentview.nativeapp.chat.buildpage.task

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.builtScreens
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.LargeShot
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.ScreenChoice
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.ScreenMenu
import no.pradhan.agentview.nativeapp.chat.buildpage.statesOf
import no.pradhan.agentview.nativeapp.chat.design.StateMenu
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.Hairline

// One screen of the build, large, with a choice of the feature's screens and of its states. A tap steps through a
// drawing.
@Composable
internal fun BuildPictureBody(page: BuildPage, build: EngineBuild, id: String, modifier: Modifier = Modifier) {
    val dark = isDarkApp(page.hub)
    val all = remember(build, id, dark) {
        val part = build.screens.firstOrNull { it.id == id }?.part
        builtScreens(page.chat, build, build.screens.filter { it.part == part }, dark)
    }
    val (screen, shot) = all.firstOrNull { (s) -> s.id == id } ?: return PageText("This screen has no picture")
    val states = statesOf(screen, shot)
    var picked by rememberSaveable(id) { mutableStateOf(shot.state) }
    val state = picked.takeIf { it in states } ?: shot.state
    Column(modifier) {
        if (all.size > 1 || states.size > 1) {
            ChipRow {
                ScreenMenu(all.map { (s, its) -> ScreenChoice(s.id, s.name, its.phone) }, id) {
                    page.swap(Body.Picture, it)
                }
                StateMenu(states, state) { picked = it }
            }
        }
        key(id) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                Hairline()
                LargeShot(page, shot.copy(state = state), emptyList()) {}
                Hairline()
            }
        }
    }
}
