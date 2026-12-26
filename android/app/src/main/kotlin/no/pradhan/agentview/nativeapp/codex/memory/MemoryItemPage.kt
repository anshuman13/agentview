package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.wiki.chatOf
import no.pradhan.agentview.nativeapp.codex.wiki.contestOf
import no.pradhan.agentview.nativeapp.codex.wiki.replacedClaim
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.codex.Row as Fact

private enum class Stands { Waits, Retired, Told }

private fun standsOf(f: Fact) = when (f.str("state")) {
    "proposed" -> Stands.Waits
    "retired" -> Stands.Retired
    else -> Stands.Told
}

// One memory: its words, where it came from and which chats are told it, with Edit and Retire. A suggestion has Approve
// and Reject there, and a retired one Restore.
@Composable
internal fun ColumnScope.OnePage(v: MemoryView, onBack: () -> Unit) {
    val f = v.page.about.firstOrNull()?.let(v::find)?.takeIf { it.str("state") != "rejected" }
    PageHeader("", onBack) {
        if (f != null && standsOf(f) == Stands.Told) OneMenu(v, f)
    }
    if (f == null) return if (v.st.loaded) GoneLine() else Loading("Loading memories…")
    Column(
        Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad)
            .padding(top = Tokens.sp4, bottom = Tokens.sp16)
    ) {
        if (!v.st.reached) AwayBox(v)
        OneMemory(v, f, standsOf(f))
    }
    if (!v.hub.readOnly) OneButtons(v, f)
}

@Composable
private fun OneMemory(v: MemoryView, f: Fact, stands: Stands) {
    if (stands == Stands.Waits) Muted(ASKS)
    if (stands == Stands.Retired) Muted(retiredLine(f, v.now))
    MemoryText(f)
    FromBlock(v, f)
    if (stands == Stands.Waits) replacedClaim(f, v.st.facts)?.let { About("In place of", it.str("text")) }
    if (stands == Stands.Told) About("Told to", toldTo(f, v.st.facts))
}

@Composable
private fun GoneLine() = Column(Modifier.padding(horizontal = Tokens.listPad)) { Muted("This memory is gone.") }

// What is typed waits for the Mac, so Edit works without it.
@Composable
private fun OneButtons(v: MemoryView, f: Fact) {
    fun then(run: () -> Unit): () -> Unit = {
        v.page.done()
        run()
    }
    val stands = standsOf(f)
    if (!v.answers && stands != Stands.Told) return
    BottomButtons(v.hub) {
        when (stands) {
            Stands.Waits -> {
                Button("Approve", then { v.ops.approve(f) }, variant = ButtonVariant.Filled, fill = true)
                Button("Reject", then { v.ops.reject(f) }, variant = ButtonVariant.Raised, fill = true)
            }

            Stands.Retired -> Button("Restore", then { v.ops.restore(f) }, variant = ButtonVariant.Raised, fill = true)

            Stands.Told -> {
                Button("Edit", { v.page.edit(f.key) }, variant = ButtonVariant.Raised, fill = true)
                if (v.answers) Button("Retire", then { v.ops.retire(f) }, variant = ButtonVariant.Raised, fill = true)
                if (v.answers && contestOf(f) != null) {
                    Button(
                        "It is right",
                        { v.ops.resolve(f) },
                        variant = ButtonVariant.Raised,
                        fill = true
                    )
                }
            }
        }
    }
}

@Composable
private fun OneMenu(v: MemoryView, f: Fact) {
    val copyText = rememberCopyText()
    val openChat = rememberOpenChat(v.hub)
    val pin = when {
        !v.answers -> null
        isPinned(f) -> MenuEntry("Unpin", "pinned") { v.ops.unpin(f) }
        else -> MenuEntry("Pin", "pin") { v.ops.pin(f) }
    }
    val chat = chatOf(f)?.let { id -> MenuEntry("Open the chat it came from", "comment") { openChat(id) } }
    val copy = MenuEntry("Copy", "copy") { copyText(f.str("text").orEmpty(), "Memory") }
    MoreButton { MenuEntries(listOfNotNull(pin, chat, copy), it) }
}
