package no.pradhan.agentview.nativeapp.chat.composer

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
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.CodeBlock
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.MoreButton
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.well
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.allowBlocked
import no.pradhan.agentview.nativeapp.app.hub.allowInMode
import no.pradhan.agentview.nativeapp.app.hub.deny
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.chat.later.LaterSheet
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.MAX_DIFF_LINES
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.Lang
import no.pradhan.agentview.nativeapp.workspace.langOf

// What you just answered, with Undo, then the oldest open request, and a quiet line when more wait behind it. The next
// one takes no taps at first. stops: the box is away and the chat runs, so Stop stands under the card.
@Composable
fun PendingList(
    pending: List<Pending>,
    mode: String,
    hub: Hub,
    provider: String? = null,
    stops: Boolean = false
) {
    if (pending.isEmpty()) return
    val (held, open) = pending.partition { hub.answers.of(it.id) != null }
    val kept = rememberSaveableStateHolder()
    Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2)) {
        // An answer moves the ones after it up under the finger.
        Rest(held.map { it.id } to open.firstOrNull()?.id) {
            for (h in held) key(h.id) {
                hub.answers.of(h.id)?.let { HeldLine(it, { hub.answers.undo(h.id) }) }
            }
            open.firstOrNull()?.let { p ->
                val auto = p is Pending.Permission && canSwitchToAuto(p.toolName, mode, provider)
                key(p.id) { OpenAsk(p, hub, auto, kept) }
            }
        }
        val more = moreAfter(open.size - 1)
        val stop = stops && open.isNotEmpty()
        if (more != null || stop) UnderAsk(more, hub, stop)
    }
}

// kept: what was typed and picked in it, which is there again after an Undo.
@Composable
private fun OpenAsk(p: Pending, hub: Hub, auto: Boolean, kept: SaveableStateHolder) {
    val still = remember(p) { p is Pending.Permission && p.toolName != "ExitPlanMode" && !ownPage(p) } &&
        LocalConfiguration.current.screenHeightDp >= STILL_MIN
    val room = Modifier.heightIn(max = cardMax())
    Box(if (still) room else room.verticalScroll(rememberScrollState())) {
        kept.SaveableStateProvider(p.id) { AskOf(p, hub, auto, still) }
    }
}

@Composable
private fun UnderAsk(
    more: String?,
    hub: Hub,
    stops: Boolean
) = Box(Modifier.fillMaxWidth().padding(top = Tokens.sp2)) {
    more?.let {
        Text(
            it,
            Modifier.align(Alignment.Center).padding(vertical = Tokens.sp4),
            style = Type.body,
            color = palette.fgMuted
        )
    }
    if (stops) Box(Modifier.align(Alignment.CenterEnd)) { StopCircle(hub) }
}

// On a tall screen a card has room for more before it scrolls.
@Composable
private fun cardMax() = maxOf(Tokens.scrollMax, LocalConfiguration.current.screenHeightDp.dp * CARD_SHARE)

// The chat a card answers for, when it is not the one on screen (the session list's answer sheet), and how it opens.
class CardChat(val id: String, val open: () -> Unit)

val LocalCardChat = staticCompositionLocalOf<CardChat?> { null }

// One request alone. What you typed and picked is there again after an Undo.
@Composable
fun PendingAsk(p: Pending, hub: Hub) {
    val held = hub.answers.of(p.id)
    val kept = rememberSaveableStateHolder()
    Rest(p.id to (held == null)) {
        if (held != null) {
            HeldLine(held, { hub.answers.undo(p.id) })
        } else {
            kept.SaveableStateProvider(p.id) { AskOf(p, hub, auto = false, still = false) }
        }
    }
}

// still: the title and the buttons of a permission stay on screen, and only what is between them scrolls.
@Composable
private fun AskOf(p: Pending, hub: Hub, auto: Boolean, still: Boolean) {
    when {
        p is Pending.Question -> QuestionAsk(p, hub)
        p is Pending.Permission && p.toolName == "ExitPlanMode" -> PlanAsk(p, hub)
        p is Pending.Permission -> PermissionAsk(p, hub, auto, still)
    }
}

@Composable
internal fun Desc(text: String) = Text(text, style = Type.subheadline, color = palette.fgMuted)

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
internal fun MoreWays(p: Pending, hub: Hub, answers: @Composable (close: () -> Unit) -> Unit) {
    var later by remember(p.id) { mutableStateOf(false) }
    MoreButton(label = "More ways to answer", icon = "ellipsis") { close ->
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
            hub.permission(p, true, true, chat, read = p.readFirst)
        })
    }
    if (auto) {
        MenuItem("Allow and switch to Auto", "zap", {
            close()
            hub.allowInMode(p, "auto")
        })
    }
}

@Composable
private fun PermissionAsk(p: Pending.Permission, hub: Hub, auto: Boolean, still: Boolean) {
    if (remember(p) { ownPage(p) }) {
        AskCard(p.title, trailing = { MoreWays(p, hub) {} }) { ChangeAsk(p, hub) }
        return
    }
    val open = LocalCardChat.current?.open?.takeIf { p.readFirst }
    var seen by remember(p.id) { mutableStateOf(!p.readFirst) }
    val more = @Composable { MoreWays(p, hub) { close -> if (open == null && seen) AllowWays(p, hub, auto, close) } }
    AskCard(p.title, trailing = more) {
        Column(
            if (still) Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()) else Modifier,
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            if (p.detail.isNotEmpty() && p.detail != p.title) Desc(p.detail)
            PermissionBody(p) { seen = true }
        }
        Decision(p, hub, open, seen)
    }
}

// Both answer at once; after a Deny the chat's box asks why. onOpen: it has Open instead of Allow. Deny is the main
// button of one that is read first, whose Allow waits until its end was `seen`.
@Composable
private fun Decision(
    p: Pending.Permission,
    hub: Hub,
    onOpen: (() -> Unit)? = null,
    seen: Boolean = true
) {
    val chat = LocalCardChat.current?.id
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        val allow = { hub.permission(p, true, chat = chat, read = p.readFirst) }
        val deny = { hub.deny(p, chat) }
        if (p.readFirst && onOpen == null) {
            Primary("Deny", deny)
            Button("Allow", allow, variant = ButtonVariant.Danger, size = ButtonSize.Lg, enabled = seen, fill = true)
        } else {
            if (onOpen != null) Primary("Open", onOpen) else Primary("Allow", allow)
            Secondary("Deny", onClick = deny)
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
            Text(input.s("url"), style = Mono, color = palette.fg)
            input.s("prompt").takeIf { it.isNotEmpty() }?.let { Desc(it) }
        }
        "WebSearch" -> Text(input.s("query"), style = Mono, color = palette.fg)
        else -> {
            val rows = input.entries
                .map { (k, v) -> k to (if (v is JsonPrimitive && v.isString) v.content else v.toString()) }
                .filter { it.second.isNotEmpty() }
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                rows.forEach { (k, v) -> KeyValue(k, v, p.readFirst) }
            }
        }
    }
}

@Composable
private fun EditBody(tool: String, input: JsonObject) {
    val files = editFiles(tool, input)
    if (files.isEmpty()) Text(input.s("file_path"), style = Mono, color = palette.fg)
    files.forEachIndexed { i, f ->
        // Edits of one file stand under its path together.
        if (f.title != files.getOrNull(i - 1)?.title) Text(f.title, style = Mono, color = palette.fg)
        val lines = lineDiff(f.old, f.new)
        if (lines.isNotEmpty()) DiffView(lines, langOf(f.path))
    }
}

@Composable
private fun KeyValue(k: String, v: String, whole: Boolean) {
    var open by rememberSaveable(k, v) { mutableStateOf(whole) }
    val long = v.length > LONG_VALUE_CHARS || v.lines().size > LONG_VALUE_LINES
    Column {
        Text(k, style = Mono, color = palette.fgMuted)
        Text(
            v,
            style = Type.subheadline,
            color = palette.fg,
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
        ).well(palette).verticalScroll(rememberScrollState()).padding(vertical = Tokens.sp2)
    ) {
        for (l in shown) DiffCodeLine(l, lang, wrap = codeWrap, scroll = scroll, gutter = Tokens.sp8)
        if (lines.size > MAX_DIFF_LINES) {
            Text(
                "${lines.size - MAX_DIFF_LINES} more lines",
                style = Type.footnote,
                color = palette.fgMuted,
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
            Text(words.done, style = Type.footnote, color = palette.fgMuted)
        } else {
            Primary(words.action) { hub.allowBlocked(ev.id) }
        }
    }
}

private const val CARD_SHARE = 0.65f

// A phone on its side has no room for still buttons, in dp: there the whole card scrolls.
private const val STILL_MIN = 480
private const val LONG_VALUE_CHARS = 160
private const val LONG_VALUE_LINES = 3
