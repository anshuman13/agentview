package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.allowBlocked
import no.pradhan.agentview.nativeapp.app.hub.deny
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.app.hub.setMode
import no.pradhan.agentview.nativeapp.chat.chats.rememberAskReady
import no.pradhan.agentview.nativeapp.chat.later.LaterSheet
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.CodeBlock
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.MAX_DIFF_LINES
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.ui.well
import no.pradhan.agentview.nativeapp.workspace.CommentSheet
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.Lang
import no.pradhan.agentview.nativeapp.workspace.langOf

// The oldest open request, and a quiet line when more wait behind it. The next one takes no taps at first.
@Composable
fun PendingList(pending: List<Pending>, mode: String, hub: Hub, provider: String? = null) {
    val p = pending.firstOrNull() ?: return
    Column(Modifier.padding(horizontal = Tokens.sp4, vertical = Tokens.sp2)) {
        key(p.id) {
            Box(
                Modifier.heightIn(max = Tokens.scrollMax).noTaps(!rememberAskReady())
                    .verticalScroll(rememberScrollState())
            ) {
                val auto = p is Pending.Permission && canSwitchToAuto(p.toolName, mode, provider)
                PendingAsk(p, mode, hub, auto, provider)
            }
        }
        moreAfter(pending.size - 1)?.let {
            Text(
                it,
                Modifier.align(Alignment.CenterHorizontally).padding(vertical = Tokens.sp4),
                style = Type.footnote,
                color = av.fgMuted
            )
        }
    }
}

private val PLAN_MODE_ICONS = mapOf("acceptEdits" to "edit", "auto" to "zap")

// The chat a card answers for, when it is not the one on screen (the session list's answer sheet), and how it opens.
class CardChat(val id: String, val open: () -> Unit)

val LocalCardChat = staticCompositionLocalOf<CardChat?> { null }

@Composable
fun PendingAsk(p: Pending, mode: String, hub: Hub, auto: Boolean = false, provider: String? = null) {
    when {
        p is Pending.Question -> QuestionAsk(p, hub)
        p is Pending.Permission && p.toolName == "ExitPlanMode" -> PlanAsk(p, mode, hub, provider)
        p is Pending.Permission -> PermissionAsk(p, hub, auto)
    }
}

@Composable
internal fun Desc(text: String) = Text(text, style = Type.subheadline, color = av.fgMuted)

@Composable
internal fun Primary(text: String, onClick: () -> Unit) {
    Button(text, onClick, variant = ButtonVariant.Filled, size = ButtonSize.Lg, fill = true)
}

@Composable
internal fun Secondary(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(text, onClick, size = ButtonSize.Lg, enabled = enabled, fill = true)
}

// The menu of a card: Later, after what else answers it. `answers` draws those.
@Composable
private fun MoreWays(p: Pending, hub: Hub, answers: @Composable (close: () -> Unit) -> Unit) {
    var later by remember(p.id) { mutableStateOf(false) }
    MoreButton("More ways to answer", icon = "ellipsis") { close ->
        answers(close)
        MenuItem("Later", "clock", {
            close()
            later = true
        })
    }
    if (later) LaterSheet(p, hub) { later = false }
}

@Composable
private fun AllowWays(p: Pending.Permission, hub: Hub, auto: Boolean, close: () -> Unit) {
    val chat = LocalCardChat.current?.id
    if (p.canAlwaysAllow) {
        MenuItem("Always allow", "check-all", {
            close()
            hub.permission(p.id, true, true, chat, read = p.readFirst)
        })
    }
    if (auto) {
        MenuItem("Allow and switch to Auto", "zap", {
            close()
            hub.setMode("auto")
            hub.permission(p.id, true, read = p.readFirst)
        })
    }
}

@Composable
fun PermissionAsk(p: Pending.Permission, hub: Hub, auto: Boolean = false) {
    if (remember(p) { ownPage(p) }) {
        AskCard(p.title, trailing = { MoreWays(p, hub) {} }) { ChangeAsk(p, hub) }
        return
    }
    val open = LocalCardChat.current?.open?.takeIf { p.readFirst }
    var seen by remember(p.id) { mutableStateOf(!p.readFirst) }
    val more = @Composable { MoreWays(p, hub) { close -> if (open == null && seen) AllowWays(p, hub, auto, close) } }
    AskCard(p.title, trailing = more) {
        if (p.detail.isNotEmpty() && p.detail != p.title) Desc(p.detail)
        PermissionBody(p) { seen = true }
        Decision(p, hub, "Allow", "Deny", open, seen)
    }
}

@Composable
private fun PlanAsk(p: Pending.Permission, mode: String, hub: Hub, provider: String?) {
    val paragraphs = remember(p.input) { planParagraphs(p.input.s("plan")) }
    var notes by remember(p.id) { mutableStateOf(emptyMap<Int, String>()) }
    var editing by remember(p.id) { mutableStateOf<Int?>(null) }
    val modes = planApproveModes(mode, provider)
    val more = @Composable {
        MoreWays(p, hub) { close ->
            for ((m, label) in modes) MenuItem(label, PLAN_MODE_ICONS.getValue(m), {
                close()
                hub.setMode(m)
                hub.permission(p.id, true)
            })
        }
    }
    AskCard(p.title, trailing = more) {
        if (paragraphs.isNotEmpty()) {
            Column(
                Modifier.heightIn(
                    max = Tokens.scrollTall
                ).well(av).verticalScroll(rememberScrollState()).padding(Tokens.sp6),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                paragraphs.forEachIndexed { i, text ->
                    Column(Modifier.fillMaxWidth().clickable { editing = i }) {
                        Markdown(text)
                        notes[i]?.takeIf {
                            it.isNotEmpty()
                        }?.let {
                            Text(
                                it,
                                Modifier.padding(start = Tokens.sp4, top = Tokens.sp2),
                                style = Type.subheadline,
                                color = av.fgMuted
                            )
                        }
                    }
                }
            }
        }
        if (p.detail.isNotEmpty()) Desc(p.detail)
        Decision(p, hub, "Approve", "Keep planning") { planFeedback(paragraphs, notes) }
    }
    editing?.let { i ->
        CommentSheet(
            "Comment on the plan",
            planQuote(
                paragraphs[i]
            ),
            onSend = { t -> notes = notes + (i to t.trim()) },
            onDismiss = {
                editing = null
            },
            initial = notes[i] ?: "",
            sendLabel = "Add comment"
        )
    }
}

// Both answer at once; after a no the chat's box asks why. The comments made on a plan go with it. onOpen: it has Open
// instead of `yes`. `no` is the main button of one that is read first, whose `yes` waits until its end was `seen`.
@Composable
private fun Decision(
    p: Pending.Permission,
    hub: Hub,
    yes: String,
    no: String,
    onOpen: (() -> Unit)? = null,
    seen: Boolean = true,
    comments: () -> String = { "" }
) {
    val chat = LocalCardChat.current?.id
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        val allow = { hub.permission(p.id, true, chat = chat, read = p.readFirst) }
        val deny = { hub.deny(p.id, chat, comments()) }
        if (p.readFirst && onOpen == null) {
            Primary(no, deny)
            Button(yes, allow, variant = ButtonVariant.Danger, size = ButtonSize.Lg, enabled = seen, fill = true)
        } else {
            if (onOpen != null) Primary("Open", onOpen) else Primary(yes, allow)
            Secondary(no, onClick = deny)
        }
    }
}

// onEnd: the last of it is on screen.
@Composable
private fun PermissionBody(p: Pending.Permission, onEnd: () -> Unit) {
    if (p.toolName == "Bash") {
        CommandBody(p, p.input.s("command"), onEnd)
    } else {
        Column(
            Modifier.onGloballyPositioned { if (it.endShows()) onEnd() },
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) { InputBody(p) }
    }
}

@Composable
private fun InputBody(p: Pending.Permission) {
    val input = p.input
    when (p.toolName) {
        "Edit", "Write", "MultiEdit" -> EditBody(p.toolName, input)
        "WebFetch" -> {
            Text(input.s("url"), style = Mono, color = av.fg)
            input.s("prompt").takeIf { it.isNotEmpty() }?.let { Desc(it) }
        }
        "WebSearch" -> Text(input.s("query"), style = Mono, color = av.fg)
        else -> {
            val rows = input.entries
                .map { (k, v) -> k to (if (v is JsonPrimitive && v.isString) v.content else v.toString()) }
                .filter { it.second.isNotEmpty() }
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) { rows.forEach { (k, v) -> KeyValue(k, v, p.readFirst) } }
        }
    }
}

@Composable
private fun EditBody(tool: String, input: JsonObject) {
    val files = editFiles(tool, input)
    if (files.isEmpty()) Text(input.s("file_path"), style = Mono, color = av.fg)
    files.forEachIndexed { i, f ->
        // Edits of one file stand under its path together.
        if (f.title != files.getOrNull(i - 1)?.title) Text(f.title, style = Mono, color = av.fg)
        val lines = lineDiff(f.old, f.new)
        if (lines.isNotEmpty()) DiffView(lines, langOf(f.path))
    }
}

@Composable
private fun KeyValue(k: String, v: String, whole: Boolean) {
    var open by rememberSaveable(k, v) { mutableStateOf(whole) }
    val long = v.length > LONG_VALUE_CHARS || v.lines().size > LONG_VALUE_LINES
    Column {
        Text(k, style = Mono, color = av.fgMuted)
        Text(
            v,
            style = Type.subheadline,
            color = av.fg,
            maxLines = if (long && !open) LONG_VALUE_LINES else Int.MAX_VALUE
        )
        if (long) {
            MoreRow(if (open) "Show less" else "Show more", { open = !open }, start = 0.dp, wide = false)
        }
    }
}

@Composable
fun DiffView(lines: List<DiffLine>, lang: Lang = Lang.Plain, modifier: Modifier = Modifier) {
    val shown = lines.take(MAX_DIFF_LINES)
    val scroll = rememberScrollState()
    Column(
        modifier.heightIn(
            max = Tokens.scrollMid
        ).well(av).verticalScroll(rememberScrollState()).padding(vertical = Tokens.sp2)
    ) {
        for (l in shown) DiffCodeLine(l, lang, wrap = codeWrap, scroll = scroll, gutter = Tokens.sp8)
        if (lines.size > MAX_DIFF_LINES) {
            Text(
                "${lines.size - MAX_DIFF_LINES} more lines",
                style = Type.footnote,
                color = av.fgMuted,
                modifier = Modifier.padding(horizontal = Tokens.sp6)
            )
        }
    }
}

private class BlockedWords(val title: String, val action: String, val done: String)

private val ruleWords = BlockedWords("Auto mode blocked this", "Allow and retry", "Allowed for this chat")
private val folderWords = BlockedWords("Upload needs a folder", "Add folder and retry", "Added to this chat")

@Composable
fun BlockedAsk(ev: ChatEvent, hub: Hub, modifier: Modifier = Modifier) {
    val words = if (ev.dir == null) ruleWords else folderWords
    AskCard(words.title, modifier) {
        CodeBlock(ev.dir ?: blockedRule(ev.rule), modifier = Modifier.heightIn(max = Tokens.scrollShort))
        if (ev.reason.isNotEmpty()) Desc(ev.reason)
        if (ev.allowed) {
            Text(words.done, style = Type.footnote, color = av.fgMuted)
        } else {
            Primary(words.action) { hub.allowBlocked(ev.id) }
        }
    }
}

private const val LONG_VALUE_CHARS = 160
private const val LONG_VALUE_LINES = 3
