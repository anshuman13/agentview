package no.pradhan.agentview.nativeapp.chat.buildpage.night

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.FeatureMark
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.TaskLine
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkLine
import no.pradhan.agentview.nativeapp.chat.buildpage.foundRows
import no.pradhan.agentview.nativeapp.chat.buildpage.lookRow
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NightEvent
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

@Composable
internal fun NightLine(build: EngineBuild, now: Long) {
    nightLine(build, now)?.let { Box(Modifier.padding(bottom = Tokens.sp4)) { PageText(it, color = av.fgMuted) } }
}

// Under the features you asked for: what the build found by itself, and what happened by the clock, newest first.
internal fun LazyListScope.nightRows(page: BuildPage, build: EngineBuild, asks: Set<Int>) {
    val planning = page.plan?.takeIf { !it.started }?.slug
    val found = foundRows(build, asks, planning)
    val look = lookRow(build, asks)
    if (found.isNotEmpty() || look != null) item(key = "found") { SectionHeader("Found by itself") }
    items(found, key = { "found-${it.id}" }) { row ->
        WorkLine(row.name, row.word, { page.open(Body.Part, row.id) }) { FeatureMark(row.mark, it) }
    }
    if (look != null) item(key = "look") { TaskLine(page, look) }
    if (build.night.isNotEmpty()) item(key = "night") { SectionHeader("The night") }
    items(build.night.asReversed()) { Happened(it, opens(page, build, it)) }
}

private fun opens(page: BuildPage, build: EngineBuild, event: NightEvent): (() -> Unit)? {
    val look = if (event.look) lookAt(build) else null
    // A build with one feature is on its page already.
    val part = build.parts.firstOrNull { it.id == event.feature }?.takeIf { build.parts.size > 1 }
    return when {
        look != null -> ({ page.open(Body.Task, "$look") })
        part != null -> ({ page.open(Body.Part, part.id) })
        else -> null
    }
}

@Composable
private fun Happened(event: NightEvent, onOpen: (() -> Unit)?) = Row(
    Modifier.fillMaxWidth().then(if (onOpen == null) Modifier else Modifier.clickable(onClick = onOpen))
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    val wide = Tokens.sp24 * LocalDensity.current.fontScale.coerceAtLeast(1f)
    Text(clock(event.at), Modifier.width(wide), style = Type.body, color = av.fgMuted)
    Text(event.text, Modifier.weight(1f), style = Type.body, color = av.fg)
}
