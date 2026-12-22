package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.work.openSavedOver
import no.pradhan.agentview.nativeapp.chat.work.openWork
import no.pradhan.agentview.nativeapp.codex.autopilot.SHOW_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av

// A build the agent started with start_build, with its spec, state, task and last round, Open spec
// for its spec in the file panel and Open for the build chat.
@Composable
internal fun BuildCard(hub: Hub, it: Item.Step) {
    val state by hub.store.state.collectAsStateWithLifecycle()
    val sessionId = state.session?.sessionId
    val index = state.events
        .filter { e -> e.kind == "tool_use" && e.name == BUILD_TOOL }
        .indexOfFirst { e -> e.id == it.use.id }
        .coerceAtLeast(0)
    val tick = state.events.size
    var builds by remember { mutableStateOf<List<SpawnedBuild>>(emptyList()) }
    val card = buildCard(it.use.input.s("spec"), it.use.input.s("request"), it.result?.text, index, builds)
    val active = card.status != "Done" && card.status != "Stopped"
    val scope = rememberCoroutineScope()

    WhileStarted(sessionId, tick, active) {
        if (sessionId == null) return@WhileStarted
        delay(BUILD_POLL_DELAY_MS)
        pollBuilds(hub.api, sessionId, again = active) { b -> builds = b }
    }

    var sent by remember { mutableStateOf<String?>(null) }
    val resume = card.resume?.takeIf { r -> sent != "${r.run}:${card.status}" }
    val asks = asksDesign(hub, resume?.run)
    val actions = cardActions(hub, card, resume, asks, scope) { sent = it }
    val meta = listOf(card.tasks, card.round).filter { s -> s.isNotEmpty() }.joinToString(" · ")
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.groupCard)) {
        ListRow(
            if (card.title.isNotEmpty()) "Build: ${card.title}" else "Build",
            leading = { AvIcon("tools", null, Tokens.icon) },
            trailing = if (actions.isEmpty()) {
                null
            } else {
                {
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                        for ((label, variant, action) in actions) {
                            Button(label, action, variant = variant, size = ButtonSize.Sm)
                        }
                    }
                }
            },
        )
        Column(
            Modifier.padding(
                start = Tokens.listPad + Tokens.leadWidth + Tokens.sp8,
                end = Tokens.listPad,
                bottom = Tokens.sp6
            ),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
        ) {
            Text(card.status, style = Type.body, color = av.fg)
            if (meta.isNotEmpty()) {
                Text(meta, style = Type.meta, color = av.metaFg)
            }
        }
    }
}

private typealias CardAction = Triple<String, ButtonVariant, () -> Unit>

private fun cardActions(
    hub: Hub,
    card: BuildCardText,
    resume: BuildCardResume?,
    asksDesign: Boolean,
    scope: CoroutineScope,
    onSent: (String) -> Unit
): List<CardAction> {
    val go: (() -> Unit)? = when (val open = card.open) {
        is BuildCardOpen.Chat -> ({ openWork(hub, open.id) })
        is BuildCardOpen.Session -> ({ scope.launch { hub.openSavedOver(open.id) } })
        null -> null
    }
    return listOfNotNull(
        resume?.let { r ->
            if (asksDesign) {
                CardAction(SHOW_DESIGN, ButtonVariant.Outlined) { hub.showDesign(r.chat) }
            } else {
                CardAction(r.label, ButtonVariant.Outlined) {
                    hub.post(runCmd(r.run, "resume"), r.chat)
                    onSent("${r.run}:${card.status}")
                }
            }
        },
        card.spec?.let { spec ->
            val chat = (card.open as? BuildCardOpen.Chat)?.id.orEmpty()
            CardAction("Open spec", ButtonVariant.Outlined) { hub.shell.spec.value = SpecLink(spec, chat) }
        },
        go?.let { CardAction("Open", ButtonVariant.Outlined, it) },
    )
}

private const val BUILD_POLL_DELAY_MS = 500L
