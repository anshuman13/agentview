package no.pradhan.agentview.nativeapp.app.hub

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.workspace.GitFile
import no.pradhan.agentview.nativeapp.workspace.UndoReply
import no.pradhan.agentview.nativeapp.workspace.Undone
import no.pradhan.agentview.nativeapp.workspace.changedAsk
import no.pradhan.agentview.nativeapp.workspace.pathsBody
import no.pradhan.agentview.nativeapp.workspace.undoneLine

private const val NOTHING = "Nothing was undone"
private const val OFFER_MS = 10_000L
private const val CHANGED = 409

// A question about an undo, asked on whatever page is open.
class UndoAsk(val title: String, val detail: String, val action: String, val run: () -> Unit)

// `discard` goes back to what is staged, `revert` to the last commit.
fun Hub.undoFiles(route: String, files: List<GitFile>, done: (Boolean) -> Unit) {
    val chat = pageChat
    undoing(chat, done) { api.post("/api/git/$route", pathsBody(files), chat) }
}

// Saves the file without one of its changes. `mtime` is when it was read: the server refuses when it changed since, so
// an undo never takes out newer text.
fun Hub.undoChange(path: String, text: String, mtime: Double?, done: (Boolean) -> Unit) {
    val chat = pageChat
    val read = mtime?.let { "&mtime=$it" }.orEmpty()
    undoing(chat, done) {
        try {
            api.put("/api/file?path=${enc(path)}&undo=1$read", text, chat)
        } catch (e: ApiError) {
            throw if (e.code == CHANGED) ApiError("Not undone. ${changedAsk(listOf(path)).first}", CHANGED) else e
        }
    }
}

// The server keeps a copy before it undoes anything. When it can't, nothing is undone and this can be tried again.
private fun Hub.undoing(chat: String, done: (Boolean) -> Unit, send: suspend () -> String) {
    var reply = UndoReply()
    var why: String? = null
    writes.run("Not undone", {
        try {
            reply = protocolJson.decodeFromString(send())
        } catch (e: ApiError) {
            why = e.message?.takeIf { it.startsWith(NOTHING) } ?: throw e
        }
    }) { ok ->
        why?.let {
            val detail = "${it.removePrefix("$NOTHING. ")}. Your changes are still there."
            undoAsk.value = UndoAsk(NOTHING, detail, "Retry") { undoing(chat, done, send) }
        }
        reply.undone?.let { offer(it, chat, back = false) }
        done(ok && why == null)
    }
}

private fun Hub.offer(copy: Undone, chat: String, back: Boolean) {
    val (text, action) = undoneLine(copy.files, back)
    undoable.tryEmit(Undoable(text, OFFER_MS, { bringBack(copy, chat, back, force = false) }, action))
}

private fun Hub.bringBack(copy: Undone, chat: String, back: Boolean, force: Boolean) {
    var reply = UndoReply()
    writes.run("Not brought back", {
        val body = buildJsonObject {
            put("id", copy.id)
            put("force", force)
        }
        reply = protocolJson.decodeFromString(api.post("/api/git/bring-back", body.toString(), chat))
    }) {
        if (reply.changed.isNotEmpty()) {
            val (title, detail) = changedAsk(reply.changed)
            undoAsk.value = UndoAsk(title, detail, "Replace") { bringBack(copy, chat, back, force = true) }
        }
        reply.undone?.let { offer(it, chat, !back) }
        copy.files.firstOrNull()?.let(fileChanged::tryEmit)
    }
}
