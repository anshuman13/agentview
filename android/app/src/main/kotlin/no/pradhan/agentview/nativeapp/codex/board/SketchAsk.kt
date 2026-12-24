package no.pradhan.agentview.nativeapp.codex.board

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

// What the task's own chat is asked to draw (server/src/board/draw.ts). An answer counts also when the task was closed
// meanwhile, so all of it runs with the app and not with the page.

// A new task has no chat yet that could change a sketch.
internal val TaskWork.refines get() = card != null && !readOnly

internal fun TaskWork.changeOf(key: SketchKey) = hub.sketchChanges.of(card.orEmpty(), key)

private fun TaskWork.act(key: SketchKey, act: JsonObject, took: () -> Unit) {
    val (id, change) = (card ?: return) to changeOf(key)
    hub.viewModelScope.launch {
        sketches.settle(key)
        api.act(id, act).onSuccess {
            sketches[key].take(it)
            took()
        }.onFailure { change.refuse(it.message.orEmpty()) }
    }
}

// Sends the field and the notes on the version on show.
internal fun TaskWork.sendChange(key: SketchKey) {
    val state = sketches[key]
    if (!refines || state.got !is Got.Here) return
    val change = changeOf(key)
    val asked = change.ask(state.shown?.version?.version) ?: return
    val text = if (asked.again) "" else asked.text
    val notes = if (asked.again) emptyList() else asked.notes
    act(key, changeAct(key, asked.version, text, notes)) { change.took(asked) }
}

internal fun TaskWork.makeNewest(key: SketchKey, version: Int) {
    val change = changeOf(key)
    if (!refines || change.busy) return
    change.begin()
    act(key, newestAct(key, version), change::done)
}

// Has the first version of a new sketch drawn, from its line of text, the title and the description.
internal fun TaskWork.drawFirst() {
    val id = card ?: return
    val asked = first.text.trim()
    if (first.busy || asked.isEmpty()) return
    first.busy = true
    first.refused = null
    save()
    hub.viewModelScope.launch {
        sketches.settle(null)
        api.act(id, drawAct(asked)).onSuccess(::tookFirst).onFailure {
            val why = "Not drawn: ${it.message}"
            first.refused = why
            if (left) hub.notify(why) else first.open = true
        }
        first.busy = false
    }
}

// The sketch is being drawn: its line goes in the description. A task that was closed may be open in another page, so
// there the line goes under the text it has now.
private fun TaskWork.tookFirst(sketch: CardSketch) {
    first.open = false
    first.text = ""
    val line = sketchLine(sketch.name, sketch.slug, sketch.screen)
    if (left) return sketches.linkClosed(hub.codex, line)
    sketches[SketchKey(sketch.slug, sketch.screen)].take(sketch)
    add(line)
}
