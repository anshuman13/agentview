package no.pradhan.agentview.nativeapp.codex.wiki

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.pageTitle
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.splitTitle
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.nameHue
import no.pradhan.agentview.nativeapp.ui.tinted
import androidx.compose.foundation.layout.Row as LayoutRow

private const val FEED_SHOWN = 5
private const val REMEMBER_MAX = 400

@Composable
private fun NoteTile() = Box(
    Modifier.size(
        Tokens.leadWidth + Tokens.sp2
    ).clip(RoundedCornerShape(Tokens.radiusSm)).background(av.cKnowledge.tinted()),
    contentAlignment = Alignment.Center
) {
    AvIcon("note", null, tint = av.cKnowledge)
}

// A coloured tile for a page, the colour fixed by its id and the icon by its section.
@Composable
internal fun PageTile(p: Row) {
    val hue = nameHue(p.id, av)
    val glyph = pageGlyph(p.str("section"))
    Box(
        Modifier.size(Tokens.leadWidth + Tokens.sp2).clip(RoundedCornerShape(Tokens.radiusSm)).background(hue.tinted()),
        contentAlignment = Alignment.Center
    ) {
        AvIcon(glyph, null, tint = hue)
    }
}

// Retired pages, newest first, each with Restore (web wiki/WikiIndex.tsx Archived).
@Composable
internal fun ArchivedSheet(
    pages: List<Row>,
    now: Long,
    actions: TaskActions,
    readOnly: Boolean,
    onDismiss: () -> Unit
) {
    Sheet(onDismiss, "Archived pages", padded = false, count = pages.size.toString()) {
        Group {
            pages.forEachIndexed { i, p ->
                if (i > 0) Hairline()
                ListRow(
                    pageTitle(p),
                    "${p.str("section")?.ifEmpty { null } ?: "Pages"} · Archived ${agoShort(p.updatedAt, now)}",
                    leading = {
                        PageTile(p)
                    },
                    trailing = if (readOnly) {
                        null
                    } else {
                        (
                            {
                                Button("Restore", {
                                    actions.change(p, mapOf("state" to null), "Restored ${pageTitle(p)}")
                                }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                            }
                            )
                    }
                )
            }
        }
    }
}

private const val NOTES_SHOWN = 20

// Loose notes (web wiki/Notes.tsx): New note, then the notes newest first.
@Composable
internal fun NotesSheet(
    notes: List<Row>,
    now: Long,
    actions: TaskActions,
    profile: String,
    readOnly: Boolean,
    onDismiss: () -> Unit,
    onNote: (Row) -> Unit
) {
    var adding by remember { mutableStateOf(false) }
    var all by remember { mutableStateOf(false) }
    Sheet(onDismiss, "Notes", padded = false, count = notes.size.toString()) {
        if (!readOnly) Group { ListRow("New note", leading = { AvIcon("add") }, onClick = { adding = true }) }
        if (notes.isEmpty()) {
            EmptyState(
                "No notes yet",
                "Notes you save and asks marked Nothing asked show here",
                icon = "note",
                hue = av.cKnowledge
            )
        } else {
            Group(Modifier.padding(top = Tokens.sp4)) {
                (if (all) notes else notes.take(NOTES_SHOWN)).forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    NoteRow(r, now, actions, readOnly, onNote)
                }
            }
        }
        if (!all && notes.size > NOTES_SHOWN) {
            ShowAll(notes.size, { all = true })
        }
    }
    if (adding) {
        ClaimTextSheet("New note", "", "Save", {
            adding = false
        }, "First line is the title") { actions.addNote(it, profile) }
    }
}

@Composable
internal fun NoteRow(r: Row, now: Long, actions: TaskActions, readOnly: Boolean, onOpen: (Row) -> Unit) {
    ListRow(
        shownTitle(r),
        "${agoText(r.updatedAt, now)} · ${profileLabel(r.profile)}",
        leading = {
            NoteTile()
        },
        onClick = if (readOnly) null else ({ onOpen(r) }),
        menu = if (readOnly) {
            null
        } else {
            (
                { dismiss ->
                    MenuItem("Make task", "add", {
                        dismiss()
                        actions.toTask(r)
                    })
                    MenuItem("Delete", "trash", {
                        dismiss()
                        actions.deleteNote(r)
                    }, danger = true)
                }
                )
        }
    )
}

// Saves the edited note: unchanged text saves nothing and empty text deletes it.
@Composable
internal fun NoteSheet(r: Row, actions: TaskActions, onDismiss: () -> Unit) {
    val full = listOfNotNull(r.title, r.text).filter { it.isNotEmpty() }.joinToString("\n")
    ClaimTextSheet("Note", full, "Save", onDismiss, "First line is the title", allowBlank = true) { text ->
        val t = text.trim()
        if (t.isEmpty()) {
            actions.deleteNote(r)
        } else if (t != full) {
            splitTitle(
                t
            ).let { (title, body) -> actions.edit(r, mapOf("title" to title, "text" to body)) }
        }
    }
}

// Recently updated (web wiki/Feed.tsx): the 5 newest current claims with their page, source or contester and age.
@Composable
internal fun FeedSheet(facts: List<Row>, pages: List<Row>, now: Long, onDismiss: () -> Unit, onClaim: (Row) -> Unit) {
    val entries = remember(facts) { wikiFeed(facts) }
    val titles = remember(pages) { pages.associate { it.key to pageTitle(it) } }
    Sheet(onDismiss, "Recently updated", padded = false, count = entries.size.toString()) {
        if (entries.isEmpty()) {
            EmptyState(
                "No claims yet",
                "New and changed claims show here",
                icon = "book",
                hue = av.cKnowledge
            )
        } else {
            Group {
                entries.take(FEED_SHOWN).forEachIndexed { i, e ->
                    if (i > 0) Hairline()
                    ListRow(
                        e.fact.str("text") ?: "",
                        feedMeta(e, titles, now),
                        onClick = { onClaim(e.fact) },
                        state = if (e.kind == FeedKind.Contested) ({ Badge("Contested", BadgeTone.Waiting) }) else null
                    )
                }
            }
        }
    }
}

@Composable
internal fun ClaimTextSheet(
    title: String,
    initial: String,
    save: String,
    onDismiss: () -> Unit,
    placeholder: String = "What is true?",
    maxLength: Int = Int.MAX_VALUE,
    allowBlank: Boolean = false,
    onSave: (String) -> Unit
) {
    var text by remember { mutableStateOf(initial) }
    Sheet(onDismiss, title, full = false) {
        TextField(text, {
            text = it.take(maxLength)
        }, Modifier.padding(vertical = Tokens.sp4), placeholder = placeholder, minLines = 2)
        LayoutRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)) {
            Button("Cancel", onDismiss, variant = ButtonVariant.Plain)
            Button(save, {
                onDismiss()
                onSave(text)
            }, variant = ButtonVariant.Filled, enabled = allowBlank || text.isNotBlank())
        }
    }
}

internal fun TaskActions.confirmClaim(f: Row) = change(f, mapOf("at" to System.currentTimeMillis()), "Claim confirmed")

internal fun TaskActions.retireClaim(f: Row) = change(f, mapOf("state" to "retired"), "Claim retired")

// Saves a proposed claim on the page, or in Memory when the page is null, for Review.
@Composable
internal fun ProposeClaim(page: Row?, filter: String?, actions: TaskActions) {
    var open by remember { mutableStateOf(false) }
    Button("Propose claim", { open = true }, variant = ButtonVariant.Filled, icon = "add")
    if (open) {
        ClaimTextSheet("Propose claim", "", "Propose", { open = false }) { text ->
            newFact(text, page?.id, proposalProfile(page, filter), System.currentTimeMillis())?.let {
                actions.create(it, "Claim proposed")
            }
        }
    }
}

// Saves a live Memory claim at once, superseding a similar one.
@Composable
internal fun RememberClaim(onRemember: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Button("Remember", { open = true }, variant = ButtonVariant.Filled, icon = "add")
    if (open) {
        ClaimTextSheet("Remember", "", "Save", { open = false }, "What to remember", REMEMBER_MAX, onSave = onRemember)
    }
}
