package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.chat.work.rememberMinutes
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// Screen 4: a part of the build, with what works now and its tasks.
@Composable
internal fun BuildPartBody(page: BuildPage, build: EngineBuild, part: BuildPart, modifier: Modifier = Modifier) =
    Column(modifier.verticalScroll(rememberScrollState())) {
        Spacer(Modifier.padding(top = Tokens.sp2))
        val screens = build.screens.filter { it.part == part.id }
        screens.forEach { s -> key(s.id) { BuildPicture(page, build, s, named = screens.size > 1) } }
        if (part.works.isNotEmpty()) SectionHeader("Works now")
        part.works.forEach { PageText(it) }
        val tasks = build.tasks.filter { it.n in part.tasks }
        if (tasks.isNotEmpty()) SectionHeader("Tasks")
        tasks.forEach { TaskLine(page, it) }
        Spacer(Modifier.padding(bottom = Tokens.sp8))
    }

@Composable
private fun BuildPicture(page: BuildPage, build: EngineBuild, s: BuildScreen, named: Boolean) {
    val dark = isDarkApp(page.hub)
    val real = realShot(page.chat, build.id, s, dark)
    val shot = real ?: buildShot(page.chat, build.id, s, dark) ?: return
    PageShot(page, shot, Modifier.padding(horizontal = Tokens.listPad), whole = true)
    val what = when {
        real != null -> "Real screen, ${meetingWhen(real.at.toLong(), System.currentTimeMillis())}"
        shot.isDrawing -> "Drawing"
        else -> "Before the build"
    }
    PageText(listOfNotNull(s.name.takeIf { named }, what).joinToString(" \u00b7 "), Type.footnote, av.fgMuted)
}

// A task that asks opens its question, any other one its agent.
@Composable
private fun TaskLine(page: BuildPage, task: BuildTask) {
    val asks = task.state == "blocked"
    val time = rememberMinutes(task.tries.lastOrNull { it.end == null }?.start, null)
    val color = when (task.state) {
        "done" -> av.ok
        "blocked" -> av.needsYou
        else -> av.fgMuted
    }
    PairRow(
        plainTitle(task.text),
        listOf(taskWord(task.state), time).filter { it.isNotEmpty() }.joinToString(" \u00b7 "),
        color
    ) {
        page.open(if (asks) Body.Question else Body.Task, "${task.n}")
    }
}

// Goes to the chat with the part's name, and opens the conversation for the answer.
@Composable
internal fun BuildPartBar(page: BuildPage, build: EngineBuild, part: BuildPart) =
    WriteBar(page, "${build.id} ${part.id}", "Message about this part") { text, done ->
        val about = "About the part \u201c${part.name.ifEmpty { build.title }}\u201d of the build: $text"
        page.hub.submit(about, steer = false, saved = text) { page.hub.useAgain(page.chat, text) }
        done(true)
    }
