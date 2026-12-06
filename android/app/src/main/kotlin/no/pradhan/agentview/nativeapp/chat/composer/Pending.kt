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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.allowBlocked
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.app.hub.setMode
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.transcript.editPairs
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.codex.meetings.Pending
import no.pradhan.agentview.nativeapp.codex.meetings.Question
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.steerCmd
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
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lineDiff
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
        for (p in pending) PendingCard(
            p,
            mode,
            hub,
            p is Pending.Permission && canSwitchToAuto(p.toolName, mode, provider),
            provider
        )
    }
}

private val PLAN_MODE_ICONS = mapOf("acceptEdits" to "edit", "auto" to "zap")

// The chat a card answers for, when it is not the one on screen (the session list's answer sheet).
val LocalCardChat = staticCompositionLocalOf<String?> { null }

@Composable
fun PendingCard(p: Pending, mode: String, hub: Hub, auto: Boolean = false, provider: String? = null) {
    when {
        p is Pending.Question -> QuestionCard(p, hub)
        p is Pending.Permission && p.toolName == "ExitPlanMode" -> PlanCard(p, mode, hub, provider)
        p is Pending.Permission -> PermissionCard(p, mode, hub, auto)
    }
}

@Composable
internal fun Title(text: String) = Text(text, style = Type.headline, color = av.fg)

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
    Button(text, onClick, variant = ButtonVariant.Gray, size = ButtonSize.Lg, enabled = enabled, fill = true)
}

@Composable
fun PermissionCard(p: Pending.Permission, mode: String, hub: Hub, auto: Boolean = false) {
    Panel {
        if (auto) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Title(p.title) }
                MoreButton("More ways to allow") { close ->
                    MenuItem("Allow and switch to Auto", "zap", {
                        close()
                        hub.setMode("auto")
                        hub.permission(p.id, true)
                    })
                }
            }
        } else {
            Title(p.title)
        }
        PermissionBody(p)
        if (p.detail.isNotEmpty()) Desc(p.detail)
        Decision(p, mode, hub, "Allow", "Deny")
    }
}

@Composable
private fun PlanCard(p: Pending.Permission, mode: String, hub: Hub, provider: String?) {
    val paragraphs = remember(p.input) { planParagraphs(p.input.s("plan")) }
    var notes by remember(p.id) { mutableStateOf(emptyMap<Int, String>()) }
    var editing by remember(p.id) { mutableStateOf<Int?>(null) }
    val chat = LocalCardChat.current
    val modes = planApproveModes(mode, provider)
    Panel {
        if (modes.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Title(p.title) }
                MoreButton("More ways to approve") { close ->
                    for ((m, label) in modes) MenuItem(label, PLAN_MODE_ICONS.getValue(m), {
                        close()
                        hub.setMode(m)
                        hub.permission(p.id, true)
                    })
                }
            }
        } else {
            Title(p.title)
        }
        if (paragraphs.isNotEmpty()) {
            Column(
                Modifier.heightIn(
                    max = Tokens.scrollTall
                ).well(av).verticalScroll(rememberScrollState()).padding(Tokens.sp5),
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
                                color = av.accent
                            )
                        }
                    }
                }
            }
        }
        if (p.detail.isNotEmpty()) Desc(p.detail)
        Decision(p, mode, hub, "Approve", "Keep planning") {
            val text = planFeedback(paragraphs, notes)
            when {
                text.isEmpty() -> hub.permission(p.id, false, chat = chat)
                chat != null -> hub.post(steerCmd(text, java.util.UUID.randomUUID().toString()), chat)
                else -> hub.submit(text, true) {}
            }
        }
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

@Composable
private fun Decision(
    p: Pending.Permission,
    mode: String,
    hub: Hub,
    yes: String,
    no: String,
    onNo: (() -> Unit)? = null
) {
    val always = p.canAlwaysAllow && p.toolName != "ExitPlanMode"
    val chat = LocalCardChat.current
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Primary(yes) { hub.permission(p.id, true, chat = chat) }
        if (always) Secondary("Always allow") { hub.permission(p.id, true, true, chat) }
        Secondary(no) { if (onNo != null) onNo() else hub.permission(p.id, false, chat = chat) }
    }
    Hint(mode)
}

@Composable
private fun PermissionBody(p: Pending.Permission) {
    val input = p.input
    when (p.toolName) {
        "Bash" -> {
            val d = input.s("description")
            if (d.isNotEmpty() && d != p.title) Desc(d)
            CodeBlock(input.s("command"), "bash", Modifier.heightIn(max = Tokens.scrollMid), runnable = false)
        }
        "Edit", "Write", "MultiEdit" -> {
            val edits = editPairs(p.toolName, input).orEmpty()
            Text(input.s("file_path"), style = Mono, color = av.fg)
            edits.forEach { (a, b) -> DiffView(lineDiff(a, b), langOf(input.s("file_path"))) }
        }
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
            Button(if (open) "Show less" else "Show more", {
                open = !open
            }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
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
        for (l in shown) DiffCodeLine(l, lang, wrap = false, scroll = scroll, gutter = Tokens.sp8)
        if (lines.size > MAX_DIFF_LINES) {
            Text(
                "${lines.size - MAX_DIFF_LINES} more lines",
                style = Type.footnote,
                color = av.fgMuted,
                modifier = Modifier.padding(horizontal = Tokens.sp5)
            )
        }
    }
}

@Composable
private fun QuestionCard(q: Pending.Question, hub: Hub) {
    var step by remember(q.id) { mutableIntStateOf(0) }
    var answers by remember(q.id) { mutableStateOf(emptyMap<String, String>()) }
    var picked by remember(q.id) { mutableStateOf(emptyList<String>()) }
    var other by remember(q.id) { mutableStateOf<String?>(null) }
    val chat = LocalCardChat.current
    val qq = q.questions.getOrNull(step) ?: return
    val total = q.questions.size
    val multi = qq.multiSelect
    fun go(to: Int) {
        step = to
        picked = emptyList()
        other = null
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
    val result = (picked + listOfNotNull(other?.trim())).filter { it.isNotEmpty() }.joinToString(", ")
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                qq.header.ifEmpty { "Question" },
                style = Type.label,
                color = av.fgMuted,
                modifier = Modifier.weight(1f)
            )
            if (total > 1) Text("${step + 1} of $total", style = Type.label, color = av.fgMuted)
        }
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
            val text = other
            if (text == null) {
                OptionRow(multi, false, "Other…", "", null, muted = true) { other = "" }
            } else {
                TextField(
                    value = text,
                    onValueChange = { other = it },
                    placeholder = "Type your answer",
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { if (result.isNotEmpty()) answer(result) }),
                )
            }
        }
        if (step > 0 || multi || other != null) {
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                if (multi || other != null) {
                    Secondary(
                        if (step + 1 < total) "Next" else "Done",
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

@Composable
private fun OptionRow(
    multi: Boolean,
    on: Boolean,
    label: String,
    description: String,
    preview: String?,
    muted: Boolean = false,
    onPick: () -> Unit
) {
    Row(
        Modifier.fillMaxWidth().heightIn(
            min = Tokens.touch
        ).clickable(onClick = onPick).padding(vertical = Tokens.sp4, horizontal = Tokens.sp2),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp5)
    ) {
        if (multi) {
            Text(if (on) "[x]" else "[ ]", style = Mono, color = if (on) av.fg else av.fgMuted)
        } else {
            Box(
                Modifier.padding(
                    top = Tokens.sp1
                ).size(
                    Tokens.iconSm
                ).border(
                    BorderStroke(Tokens.hairline, if (on) av.accent else av.fgMuted),
                    CircleShape
                ).padding(Tokens.sp1).background(if (on) av.accent else Color.Transparent, CircleShape)
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.sp1)) {
            Text(label, style = Type.body, color = if (muted) av.fgMuted else av.fg)
            if (description.isNotEmpty()) Desc(description)
            if (preview != null) CodeBlock(preview, modifier = Modifier.heightIn(max = Tokens.scrollShort))
        }
        if (!multi && !muted) {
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
                ).padding(horizontal = Tokens.sp4, vertical = Tokens.sp1)
            )
        }
    }
}

@Composable
fun BlockedCard(ev: ChatEvent, hub: Hub) {
    val rule = blockedRule(ev.rule)
    Panel {
        Title("Auto mode blocked this")
        CodeBlock(rule, modifier = Modifier.heightIn(max = Tokens.scrollShort))
        if (ev.reason.isNotEmpty()) Desc(ev.reason)
        if (ev.allowed) {
            Text("Allowed for this chat", style = Type.footnote, color = av.fgMuted)
        } else {
            Primary("Allow and retry") { hub.allowBlocked(ev.id) }
        }
    }
}

private const val LONG_VALUE_CHARS = 160
private const val LONG_VALUE_LINES = 3
