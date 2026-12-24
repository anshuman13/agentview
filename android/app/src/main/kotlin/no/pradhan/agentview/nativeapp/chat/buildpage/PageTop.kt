package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.chat.ChatMenuItems
import no.pradhan.agentview.nativeapp.chat.NewChatFromHeader
import no.pradhan.agentview.nativeapp.chat.StandLine
import no.pradhan.agentview.nativeapp.chat.chats.titleSwipe
import no.pradhan.agentview.nativeapp.chat.work.OverLine
import no.pradhan.agentview.nativeapp.chat.work.rememberMinutes
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// Back closes what is open on the page first, then leaves the chat.
@Composable
internal fun PageTop(page: BuildPage, chat: PageChat, onBack: (() -> Unit)?) {
    val build = page.build
    val time = rememberMinutes(build?.startedAt, build?.endedAt)
    val head = pageHead(page.plan, build, page.place, time) ?: PageHead(chat.title)
    TopRow(page, chat, head, if (page.canGoBack) page::back else onBack)
}

// Over the conversation: only what the page is of.
@Composable
internal fun TalkTop(page: BuildPage, chat: PageChat, onClose: () -> Unit) {
    val title = pageHead(page.plan, page.build, page.place.copy(opened = emptyList()), "")?.title ?: chat.title
    TopRow(page, chat, PageHead(title), onClose)
}

@Composable
private fun TopRow(page: BuildPage, chat: PageChat, head: PageHead, back: (() -> Unit)?) {
    val over = chat.facts.over
    if (over != null) {
        OverLine(over, "chat", chat.facts.onParent, icon = "arrow-up", onOpen = chat.facts.onSibling)
    }
    Row(
        Modifier.fillMaxWidth().padding(
            start = if (back == null) Tokens.sp6 else Tokens.sp2,
            top = Tokens.gapXs,
            end = Tokens.sp2,
            bottom = Tokens.gapXs
        ),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (back != null) IconBtn("arrow-left", "Back", { back() }, tint = av.fg)
        Column(
            Modifier.weight(1f).heightIn(min = Tokens.touch).titleSwipe(chat.facts.onStep)
                .padding(horizontal = Tokens.sp2),
            verticalArrangement = Arrangement.Center
        ) {
            OneLine(head.title, style = Type.headline.copy(fontWeight = FontWeight.Medium))
            if (head.status != null || head.rest.isNotEmpty()) StandLine(head.status, head.rest)
        }
        PageMenu(page, chat)
    }
}

@Composable
private fun PageMenu(page: BuildPage, chat: PageChat) {
    var others by remember { mutableStateOf(false) }
    var newChat by remember { mutableStateOf(false) }
    var history by remember { mutableStateOf(false) }
    val build = page.build?.takeIf { !page.onPlan }
    MoreButton { close ->
        val then = { step: () -> Unit ->
            {
                close()
                step()
            }
        }
        specOf(page)?.let { spec ->
            MenuItem("Full spec", "file", then { page.hub.shell.spec.value = SpecLink(spec, page.chat) })
        }
        if (choices(page).size > 1) MenuItem("Other builds", "list-unordered", then { others = true })
        agentOf(page)?.let { n ->
            MenuItem("Chat of this task", "comment-discussion", then { page.open(Body.Agent, "$n") })
        }
        if (build != null) MenuItem("History", "history", then { history = true })
        MenuItem("Find in conversation", "search", then { chat.panels.find = true })
        MenuItem("New chat", "edit", then { newChat = true })
        ChatMenuItems(chat.panels, chat.facts, close)
        MenuSeparator()
        build?.let { BuildItems(page, it, close) }
        MenuItem("Archive", "archive", then { chat.panels.dialog = "archive" }, danger = true, enabled = chat.saved)
    }
    if (history && build != null) HistorySheet(page, build) { history = false }
    if (others) OtherBuilds(page) { others = false }
    if (newChat) NewChatFromHeader(page.hub, chat.cwd) { newChat = false }
}

// The open task whose agent takes no words any more, so its page has no other way to what it did.
private fun agentOf(page: BuildPage): Int? {
    val build = page.build?.takeIf { !page.onPlan && page.shown?.body == Body.Task } ?: return null
    return page.shown?.id?.toIntOrNull()?.takeIf { n ->
        workOf(build, n)?.let { it.hasAgent && !canWrite(build, it) } == true
    }
}

private fun specOf(page: BuildPage) =
    (if (page.onPlan) page.plan?.spec else page.build?.spec)?.ifEmpty { null }

@Composable
private fun BuildItems(page: BuildPage, build: EngineBuild, close: () -> Unit) {
    val enabled = !page.hub.readOnly
    val tell = { act: JsonObject ->
        close()
        page.tellBuild(act)
    }
    if (build.state == "running") {
        MenuItem("Pause after this task", "debug-pause", { tell(BuildActs.pause()) }, enabled = enabled)
    }
    if (build.state in GOES_ON) {
        MenuItem("Resume", "debug-continue", { tell(BuildActs.resume()) }, enabled = enabled)
    }
    if (build.state !in ENDED) {
        MenuItem("Stop build", "debug-stop", { tell(BuildActs.stop()) }, danger = true, enabled = enabled)
    }
}

private val GOES_ON = setOf("pausing", "paused")
private val ENDED = setOf("done", "stopped")

// id, title and what it is.
private fun choices(page: BuildPage): List<Triple<String, String, String>> {
    val plan = page.plan?.takeIf { !it.started }?.let { Triple(PICK_PLAN, it.title, "Plan") }
    val builds = page.build?.builds.orEmpty().asReversed().map {
        val state = if (it.needsYou) "Needs you" else it.state.replaceFirstChar { c -> c.uppercase() }
        Triple(it.id, it.title, "$state \u00b7 ${it.done} of ${it.total}")
    }
    return listOfNotNull(plan) + builds
}

@Composable
private fun OtherBuilds(page: BuildPage, onDismiss: () -> Unit) = Sheet(
    onDismiss,
    "Builds of this chat",
    padded = false,
    full = false
) {
    val shown = if (page.onPlan) PICK_PLAN else page.build?.id
    Group {
        choices(page).forEachIndexed { i, (id, title, meta) ->
            if (i > 0) Hairline()
            ChoiceRow(title, meta, checked = id == shown, onClick = {
                page.pick(id)
                onDismiss()
            })
        }
    }
}
