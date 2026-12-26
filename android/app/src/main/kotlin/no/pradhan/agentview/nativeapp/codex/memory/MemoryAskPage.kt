package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.anshuman13.tilework.Banner
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.Status
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.aboveSnacks
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.menu.openMenu
import no.pradhan.agentview.nativeapp.app.usedMac
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.codex.Row as Fact

private const val ALL_MEMORIES = "All memories"
private const val IN_PLACE = "In place of"

// The one that waits for an answer, with the answers at the bottom.
@Composable
internal fun ColumnScope.AskPage(v: MemoryView, folders: Loaded<List<MemoryFolder>>, onBack: (() -> Unit)?) {
    val asks = v.ask
    AskHeader(v, onBack)
    if (!v.st.loaded) return Loading("Loading memories…")
    val words = rememberWords(v)
    // The next question begins at its top, and its buttons rest for a moment.
    key(asks.id) {
        Rest(asks.id) {
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad)
                    .padding(top = Tokens.sp4, bottom = Tokens.sp16)
            ) {
                if (!v.st.reached) AwayBox(v)
                Question(v, asks, words)
                // Before anything is remembered there is nothing to list.
                if (asks != MemoryAsk.First || folders.data.orEmpty().isNotEmpty()) AllLine(v)
            }
            if (v.answers) Answers(v, asks, words)
        }
    }
}

@Composable
private fun AskHeader(v: MemoryView, onBack: (() -> Unit)?) {
    val filter = v.hub.codexFilter.value.takeIf { it != "all" }
    PageHeader("Memory", onBack = onBack, onMenu = v.hub::openMenu, trailing = filter?.let(::profileLabel)) {
        val adds = v.st.loaded && v.answers && v.ask != MemoryAsk.First
        if (adds) IconBtn("add", "New memory", { v.page.open(MemoryPlace.New) })
    }
}

@Composable
internal fun AwayBox(v: MemoryView) {
    val scope = rememberCoroutineScope()
    SaysOffline(v.hub)
    val last = v.st.lastSync
    val day = if (daysFrom(last, v.now) == 0L) "" else "${dayIn(last, v.now)} "
    val at = if (last == 0L) "" else " As it was at $day${clock(last)}."
    val line = "${usedMac(v.hub)} does not answer.$at"
    val retry = {
        if (!v.hub.connected.value) v.hub.retry()
        scope.launch { v.hub.codex.sync() }
        Unit
    }
    Banner(
        line,
        Modifier.padding(bottom = Tokens.sp6),
        status = Status.Neutral,
        action = "Retry",
        onAction = retry
    )
}

// Its caller says that the Mac does not answer and has Retry, so the shell leaves out its own Offline line.
@Composable
internal fun SaysOffline(hub: Hub) = DisposableEffect(hub) {
    hub.shell.pageSaysOffline.value = true
    onDispose { hub.shell.pageSaysOffline.value = false }
}

@Composable
private fun ColumnScope.Question(v: MemoryView, ask: MemoryAsk, words: Words) {
    when (ask) {
        // Without an answer from the hub, an empty copy says nothing.
        MemoryAsk.First -> if (v.st.reached) FirstMemory(v, words)

        MemoryAsk.Nothing -> FindLine(v)

        is MemoryAsk.Suggested -> {
            if (v.answers) Muted(ASKS)
            MemoryText(ask.fact)
            FromBlock(v, ask.fact)
            ask.old?.let { About(IN_PLACE, it.str("text")) }
        }

        is MemoryAsk.Disagree -> {
            Title("These two disagree")
            Muted("New chats are told both.")
            OneOfTwo(v, ask.new, ask.old)
            OneOfTwo(v, ask.old, ask.new)
        }

        is MemoryAsk.Old -> {
            if (v.answers) Muted("Is this still true?")
            MemoryText(ask.fact)
            About("Why you are asked", ask.why)
        }
    }
}

@Composable
private fun ColumnScope.FirstMemory(v: MemoryView, words: Words) {
    Title("Nothing is remembered yet")
    Muted(
        "Write what every new chat should know, such as how you want prices shown. Chats suggest more as you work."
    )
    if (!v.hub.readOnly) WordsField(words)
}

@Composable
private fun Answers(v: MemoryView, ask: MemoryAsk, words: Words) {
    val page = v.page
    val edit = { f: Fact -> page.open(MemoryPlace.Words, listOf(f.key)) }
    when (ask) {
        MemoryAsk.First -> WordsButton(v, words)

        MemoryAsk.Nothing -> Unit

        is MemoryAsk.Suggested -> BottomButtons(v.hub) {
            Button("Approve", { v.ops.approve(ask.fact) }, variant = ButtonVariant.Filled, fill = true)
            Button("Edit", { edit(ask.fact) }, variant = ButtonVariant.Raised, fill = true)
            Button("Reject", { v.ops.reject(ask.fact) }, variant = ButtonVariant.Raised, fill = true)
        }

        is MemoryAsk.Disagree -> BottomButtons(v.hub) {
            Button("Write it again", {
                page.open(MemoryPlace.Again, listOf(ask.new.key, ask.old.key))
            }, variant = ButtonVariant.Raised, fill = true)
            Button(
                "Keep both",
                { v.ops.run(listOf(keepBoth(ask.new, ask.old)), "Saved") },
                variant = ButtonVariant.Raised,
                fill = true
            )
        }

        is MemoryAsk.Old -> BottomButtons(v.hub) {
            Button("Still true", {
                v.ops.run(listOf(stillTrue(ask.fact, System.currentTimeMillis())), "Saved")
            }, variant = ButtonVariant.Filled, fill = true)
            Button("Edit", { edit(ask.fact) }, variant = ButtonVariant.Raised, fill = true)
            Button("Retire", { v.ops.retire(ask.fact) }, variant = ButtonVariant.Raised, fill = true)
        }
    }
}

// The answers under the page, each as wide as it.
@Composable
internal fun BottomButtons(hub: Hub, buttons: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.aboveSnacks(hub.shell.snackFloor).padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
    Arrangement.spacedBy(Tokens.sp4),
    content = buttons
)

@Composable
private fun OneOfTwo(v: MemoryView, kept: Fact, other: Fact) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(
        Modifier.padding(bottom = Tokens.sp6).fillMaxWidth().border(Tokens.hairline, palette.border, shape)
            .padding(Tokens.sp8)
    ) {
        val text = kept.str("text").orEmpty()
        Text(text, Modifier.padding(bottom = Tokens.sp4), style = Type.lead, color = palette.fgStrong)
        FromBlock(v, kept, Modifier)
        if (!v.answers) return@Column
        val now = System.currentTimeMillis()
        Button(
            "Keep this one",
            { v.ops.run(keepOne(kept, other, now), "Saved") },
            Modifier.padding(top = Tokens.sp6),
            variant = ButtonVariant.Raised,
            fill = true
        )
    }
}

@Composable
internal fun MemoryText(f: Fact) = Text(
    f.str("text").orEmpty(),
    Modifier.padding(top = Tokens.sp2, bottom = Tokens.sp10),
    style = Type.title,
    color = palette.fgStrong
)

@Composable
private fun Title(text: String) = Text(
    text,
    Modifier.padding(vertical = Tokens.sp2),
    style = Type.pageTitle,
    color = palette.fgStrong
)

@Composable
internal fun Muted(text: String) =
    Text(text, Modifier.padding(bottom = Tokens.sp6), style = Type.body, color = palette.fgMuted)

// A muted line over the words it is about.
@Composable
internal fun About(
    head: String,
    text: String?,
    modifier: Modifier = Modifier.padding(bottom = Tokens.sp10),
    onHead: (() -> Unit)? = null
) = Column(modifier) {
    val link = if (onHead == null) Modifier else Modifier.clickable(onClick = onHead)
    Text(head, link.padding(bottom = Tokens.sp2), style = Type.body, color = palette.fgMuted)
    if (!text.isNullOrEmpty()) Text(text, style = Type.body, color = palette.fg)
}

// Where a memory came from, which opens its chat.
@Composable
internal fun FromBlock(v: MemoryView, f: Fact, modifier: Modifier = Modifier.padding(bottom = Tokens.sp10)) {
    val from = memoryFrom(f, v.now)
    val chat = rememberOpenChat(v.hub)
    About(from.head, from.words, modifier, from.chat?.let { id -> { chat(id) } })
}

@Composable
private fun FindLine(v: MemoryView) = Row(
    Modifier.fillMaxWidth().clip(CircleShape).background(palette.raised)
        .border(Tokens.hairline, palette.borderCard, CircleShape)
        .clickable { v.list(search = true) }.heightIn(min = Tokens.touch)
        .padding(horizontal = Tokens.sp6),
    Arrangement.spacedBy(Tokens.sp4),
    Alignment.CenterVertically
) {
    TileworkIcon("search", null, Tokens.iconMd, tint = palette.fgMuted)
    Text("Search what chats remember", style = Type.body, color = palette.fg)
}

@Composable
private fun AllLine(v: MemoryView) = Column(Modifier.clickable { v.list() }) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).padding(vertical = Tokens.sp6),
        Arrangement.spacedBy(Tokens.sp4),
        Alignment.CenterVertically
    ) {
        Text(ALL_MEMORIES, Modifier.weight(1f), style = Type.body, color = palette.fgStrong)
        TileworkIcon("chevron-right", null, Tokens.iconMd, tint = palette.fgMuted)
    }
    Divider()
}
