package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.allowBlocked
import no.pradhan.agentview.nativeapp.app.hub.allowInMode
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.app.hub.permission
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
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.ui.takesPress
import no.pradhan.agentview.nativeapp.ui.well
import no.pradhan.agentview.nativeapp.workspace.CommentSheet
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.Lang
import no.pradhan.agentview.nativeapp.workspace.langOf

@Composable
fun PendingList(pending: List<Pending>, mode: String, hub: Hub, provider: String? = null) {
    if (pending.isEmpty()) return
    Column(
        Modifier.heightIn(
            max = Tokens.scrollMax
        ).verticalScroll(rememberScrollState()).padding(horizontal = Tokens.sp4, vertical = Tokens.sp2),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        // An answer moves the ones after it up under the finger.
        Rests(pending.map { it.id to (hub.answers.of(it.id) != null) }) {
            for (p in pending) key(p.id) {
                PendingAsk(
                    p,
                    mode,
                    hub,
                    p is Pending.Permission && canSwitchToAuto(p.toolName, mode, provider),
                    provider
                )
            }
        }
    }
}

private val PLAN_MODE_ICONS = mapOf("acceptEdits" to "edit", "auto" to "zap")

// The chat a card answers for, when it is not the one on screen (the session list's answer sheet).
val LocalCardChat = staticCompositionLocalOf<String?> { null }

// What you typed and picked is there again after an Undo.
@Composable
fun PendingAsk(p: Pending, mode: String, hub: Hub, auto: Boolean = false, provider: String? = null) {
    val held = hub.answers.of(p.id)
    val kept = rememberSaveableStateHolder()
    Rests(held == null) {
        if (held != null) {
            HeldLine(held, { hub.answers.undo(p.id) })
        } else {
            kept.SaveableStateProvider(p.id) { AskOf(p, mode, hub, auto, provider) }
        }
    }
}

@Composable
private fun AskOf(p: Pending, mode: String, hub: Hub, auto: Boolean, provider: String?) {
    when {
        p is Pending.Question -> QuestionAsk(p, hub)
        p is Pending.Permission && p.toolName == "ExitPlanMode" -> PlanAsk(p, mode, hub, provider)
        p is Pending.Permission -> PermissionAsk(p, mode, hub, auto)
    }
}

@Composable
internal fun Desc(text: String) = Text(text, style = Type.subheadline, color = av.fgMuted)

@Composable
private fun Hint(mode: String) {
    MODE_HINTS[mode]?.let { Text(it, style = Type.footnote, color = av.fgMuted) }
}

@Composable
internal fun Primary(text: String, onClick: () -> Unit) {
    Button(text, onClick, variant = ButtonVariant.Filled, size = ButtonSize.Lg, fill = true)
}

@Composable
private fun Secondary(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(text, onClick, size = ButtonSize.Lg, enabled = enabled, fill = true)
}

@Composable
fun PermissionAsk(p: Pending.Permission, mode: String, hub: Hub, auto: Boolean = false) {
    val more: (@Composable () -> Unit)? = if (auto) {
        {
            MoreButton("More ways to allow") { close ->
                MenuItem("Allow and switch to Auto", "zap", {
                    close()
                    hub.allowInMode(p, "auto")
                })
            }
        }
    } else {
        null
    }
    AskCard(p.title, trailing = more) {
        PermissionBody(p)
        if (p.detail.isNotEmpty()) Desc(p.detail)
        Decision(p, mode, hub, "Allow", "Deny", "Why not, or what to do instead")
    }
}

@Composable
private fun PlanAsk(p: Pending.Permission, mode: String, hub: Hub, provider: String?) {
    val paragraphs = remember(p.input) { planParagraphs(p.input.s("plan")) }
    var notes by rememberSaveable(p.id) { mutableStateOf(emptyMap<Int, String>()) }
    var editing by remember(p.id) { mutableStateOf<Int?>(null) }
    val modes = planApproveModes(mode, provider)
    val more: (@Composable () -> Unit)? = if (modes.isNotEmpty()) {
        {
            MoreButton("More ways to approve") { close ->
                for ((m, label) in modes) MenuItem(label, PLAN_MODE_ICONS.getValue(m), {
                    close()
                    hub.allowInMode(p, m)
                })
            }
        }
    } else {
        null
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
        Decision(p, mode, hub, "Approve", "Keep planning", "What to change") { planFeedback(paragraphs, notes) }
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

// What is typed in its field goes with the refusal as the reason, after the comments made on a plan.
@Composable
private fun Decision(
    p: Pending.Permission,
    mode: String,
    hub: Hub,
    yes: String,
    no: String,
    hint: String,
    comments: () -> String = { "" }
) {
    var note by rememberSaveable(p.id) { mutableStateOf("") }
    val always = p.canAlwaysAllow && p.toolName != "ExitPlanMode"
    val chat = LocalCardChat.current
    val refuse = { hub.permission(p, false, chat = chat, note = refusal(comments(), note)) }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Primary(yes) { hub.permission(p, true, chat = chat) }
        if (always) Secondary("Always allow") { hub.permission(p, true, true, chat) }
        AnswerField(note, { note = it }, hint) { if (note.isNotBlank()) refuse() }
        Secondary(no, onClick = refuse)
    }
    Hint(mode)
}

// The one text field of a card: a reason or a typed answer. Send on the keyboard sends it.
@Composable
private fun AnswerField(text: String, onText: (String) -> Unit, hint: String, onSend: () -> Unit) = TextField(
    text,
    onText,
    placeholder = hint,
    keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
    keyboardActions = KeyboardActions(onSend = { onSend() })
)

@Composable
private fun PermissionBody(p: Pending.Permission) {
    val input = p.input
    when (p.toolName) {
        "Bash" -> {
            val d = input.s("description")
            if (d.isNotEmpty() && d != p.title) Desc(d)
            CodeBlock(input.s("command"), "bash", Modifier.heightIn(max = Tokens.scrollMid), runnable = false)
        }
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
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) { rows.forEach { (k, v) -> KeyValue(k, v) } }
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
private fun KeyValue(k: String, v: String) {
    var open by rememberSaveable(k, v) { mutableStateOf(false) }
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

@Composable
private fun QuestionAsk(q: Pending.Question, hub: Hub) {
    var step by rememberSaveable(q.id) { mutableIntStateOf(0) }
    var answers by rememberSaveable(q.id) { mutableStateOf(emptyMap<String, String>()) }
    var picked by rememberSaveable(q.id) { mutableStateOf(emptyList<String>()) }
    var typed by rememberSaveable(q.id) { mutableStateOf("") }
    val chat = LocalCardChat.current
    val qq = q.questions.getOrNull(step) ?: return
    val total = q.questions.size
    val multi = qq.multiSelect
    fun go(to: Int) {
        step = to
        picked = emptyList()
        typed = ""
    }
    fun answer(value: String) {
        val next = answers + (qq.question to value)
        if (step + 1 >= total) {
            hub.answer(q.id, next, chat)
        } else {
            answers = next
            go(step + 1)
        }
    }
    fun pick(label: String) {
        if (!multi) answer(label) else picked = if (label in picked) picked - label else picked + label
    }
    val result = (picked + typed.trim()).filter { it.isNotEmpty() }.joinToString(", ")
    // The next question comes up in the same place.
    Rests(step) {
        AskCard(qq.header.ifEmpty { "Question" }, muted = true, meta = if (total > 1) "${step + 1} of $total" else "") {
            Text(qq.question, style = Type.body, color = av.fg)
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                for (o in qq.options) OptionRow(
                    multi,
                    o.label in picked || answers[qq.question] == o.label,
                    o.label,
                    o.description,
                    o.preview
                ) {
                    pick(o.label)
                }
                AnswerField(typed, { typed = it }, "Or type your answer") { if (result.isNotEmpty()) answer(result) }
            }
            val sends = multi || typed.isNotBlank()
            if (step > 0 || sends) {
                Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                    if (sends) {
                        Secondary(
                            if (step + 1 < total) "Next" else "Send answer",
                            enabled = result.isNotEmpty()
                        ) {
                            answer(result)
                        }
                    }
                    if (step > 0) Secondary("Back") { go(step - 1) }
                }
            }
        }
    }
}

@Composable
private fun OptionRow(
    multi: Boolean,
    on: Boolean,
    label: String,
    description: String,
    preview: String?,
    onPick: () -> Unit
) {
    Row(
        Modifier.fillMaxWidth().heightIn(
            min = Tokens.touch
        ).clickable(
            enabled = takesPress(),
            onClick = onPick
        ).padding(vertical = Tokens.sp4, horizontal = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        if (multi) {
            Text(if (on) "[x]" else "[ ]", style = Mono, color = if (on) av.fg else av.fgMuted)
        } else {
            Box(
                Modifier.padding(
                    top = Tokens.gapXs
                ).size(
                    Tokens.iconSm
                ).border(
                    BorderStroke(Tokens.hairline, if (on) av.fg else av.fgMuted),
                    CircleShape
                ).padding(Tokens.gapXs).background(if (on) av.fg else Color.Transparent, CircleShape)
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.gapXs)) {
            Text(label, style = Type.body, color = av.fg)
            if (description.isNotEmpty()) Desc(description)
            if (preview != null) CodeBlock(preview, modifier = Modifier.heightIn(max = Tokens.scrollShort))
        }
        if (!multi) {
            Text(
                "Pick",
                style = Type.label,
                color = if (on) av.bg else av.fg,
                modifier = Modifier.align(
                    Alignment.CenterVertically
                ).clip(
                    RoundedCornerShape(Tokens.radiusPill)
                ).background(
                    if (on) av.fg else Color.Transparent
                ).border(
                    BorderStroke(Tokens.hairline, if (on) av.fg else av.border),
                    RoundedCornerShape(Tokens.radiusPill)
                ).padding(horizontal = Tokens.sp4, vertical = Tokens.gapXs)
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
