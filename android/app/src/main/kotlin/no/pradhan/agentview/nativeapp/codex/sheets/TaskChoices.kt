package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.runtime.Composable
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import io.github.anshuman13.tilework.ChoiceRow
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.codex.otherProfile
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.repeatChoices
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.LENGTHS
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceOf
import no.pradhan.agentview.nativeapp.codex.tasks.estimateOf
import no.pradhan.agentview.nativeapp.codex.tasks.lengthWords
import no.pradhan.agentview.nativeapp.codex.tasks.moveRule
import no.pradhan.agentview.nativeapp.codex.tasks.skipTarget
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.tasks.whenWords
import no.pradhan.agentview.nativeapp.codex.tasks.withEstimate
import no.pradhan.agentview.nativeapp.codex.withRule

// The sheets a task's page opens: one list of choices each.

// onChoose goes on to another sheet, or to none.
@Composable
internal fun TaskChoices(
    choice: TaskChoice,
    c: TaskCtx,
    m: TaskMoves,
    onChoose: (TaskChoice?) -> Unit,
    onStep: () -> Unit
) {
    val close = { onChoose(null) }
    when (choice) {
        TaskChoice.Menu -> MenuSheet(c, m, onChoose, onStep)
        TaskChoice.Move -> MoveSheet(c.now, { at, said -> move(c, at, said) }, close)
        TaskChoice.Length -> LengthSheet(c, close)
        TaskChoice.Repeat -> RepeatSheet(c, close)
    }
}

@Composable
private fun MenuSheet(c: TaskCtx, m: TaskMoves, onChoose: (TaskChoice?) -> Unit, onStep: () -> Unit) {
    val close = { onChoose(null) }

    @Composable
    fun entry(label: CharSequence, run: () -> Unit) = ListRow(label, onClick = {
        close()
        run()
    })
    val other = otherProfile(c.row.profile)
    Sheet(close, taskTitle(c.row), padded = false) {
        if (answersIt(c.row)) {
            entry("Done") { finish(c, m) }
            if (toConfirm(c.row)) entry("Not mine") { notMine(c, m) }
        }
        entry("Add a step", onStep)
        ListRow("Say how long it takes", onClick = { onChoose(TaskChoice.Length) })
        ListRow("Repeat", onClick = { onChoose(TaskChoice.Repeat) })
        entry("Give it to Mordin", m.onGive)
        entry("Make it ${profileLabel(other).lowercase()}") {
            c.draft.save()
            c.actions.move(c.latest(), other)
        }
        entry(AnnotatedString("Delete", SpanStyle(color = palette.err))) {
            m.onClose()
            c.actions.delete(c.latest())
        }
    }
}

// The page stays, and the rule of a task that repeats moves along.
private fun move(c: TaskCtx, at: Long?, said: String) {
    c.draft.save()
    val r = c.latest()
    c.actions.reschedule(listOf(r), at, said)
    c.draft.text.rewritten { moveRule(it, r.at, at, c.now) ?: it }
}

@Composable
private fun LengthSheet(c: TaskCtx, onDismiss: () -> Unit) {
    val title = c.draft.title
    val set = estimateOf(title.typed)
    val pick = { n: Int? ->
        onDismiss()
        c.rewrite(title, "title", n?.let { "Takes ${lengthWords(it).lowercase()}" } ?: "Has no length now") {
            withEstimate(it.ifBlank { shownTitle(c.row) }, n)
        }
    }
    Sheet(onDismiss, "How long does it take?", padded = false) {
        LENGTHS.forEach { n -> ChoiceRow(lengthWords(n), checked = n == set, onClick = { pick(n) }) }
        if (set != null) ListRow("No length", onClick = { pick(null) })
    }
}

// The text carries the repeat rule, so a pick rewrites its first line.
@Composable
private fun RepeatSheet(c: TaskCtx, onDismiss: () -> Unit) {
    val text = c.draft.text
    val at = c.row.at
    val set = cadenceOf(text.typed, at, c.now)
    val pick = { key: String?, said: String ->
        onDismiss()
        c.rewrite(text, "text", said) { withRule(it, key?.let { k -> cadenceLine(k, at, c.now) }) }
    }
    Sheet(onDismiss, "Repeat", padded = false) {
        repeatChoices(at, c.now).forEach { (key, label) ->
            ChoiceRow(label, checked = key == set, onClick = {
                pick(key, "Repeats ${label.replaceFirstChar(Char::lowercase)}")
            })
        }
        if (set == "never") return@Sheet
        ListRow("Does not repeat", onClick = { pick(null, "Does not repeat now") })
        // Done makes the next copy of an open task; this moves the task itself on.
        val skip = skipTarget(c.row, c.now)?.takeIf { at != null && c.row.status == "open" }
        if (skip != null) {
            ListRow("Skip to ${whenWords(skip, c.now).replace("To", "to")}", onClick = {
                onDismiss()
                c.actions.skip(c.latest(), skip)
            })
        }
    }
}
