package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.Undoable
import no.pradhan.agentview.nativeapp.app.hub.write
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.protocolJson

private fun memoryRoute(action: String, folder: String) = "/api/memory$action?folder=${enc(folder)}"
internal suspend fun Hub.memoryFiles(folder: String): List<MemoryFile> =
    protocolJson.decodeFromString(api.get(memoryRoute("", folder)))
internal suspend fun Hub.memoryFolders(): List<MemoryFolder> =
    protocolJson.decodeFromString(api.get("/api/memory/folders", slow = true))

// Memory files belong to a folder, not to the open chat. `done` gets the text before the save, null when it failed.
internal fun Hub.saveMemory(folder: String, path: String, text: String, failure: String, done: (String?) -> Unit) =
    write(
        memoryRoute("/save", folder),
        buildJsonObject {
            put("path", path)
            put("text", text)
        }.toString(),
        failure,
        {
            protocolJson.parseToJsonElement(it).jsonObject.getValue("previous").jsonPrimitive.content
        },
        done
    )

// Deletes a memory file and its MEMORY.md lines. `done` gets what puts them back, null when it failed; that runs
// `restored` once they are back.
internal fun Hub.forgetMemory(folder: String, file: MemoryFile, restored: () -> Unit, done: (Undoable?) -> Unit) =
    write(
        memoryRoute("/remove", folder),
        buildJsonObject {
            put("path", file.path)
        }.toString(),
        "Could not forget the memory",
        { protocolJson.parseToJsonElement(it).jsonObject }
    ) { removed ->
        done(
            removed?.let {
                Undoable("Memory forgotten") {
                    write(
                        memoryRoute("/restore", folder),
                        JsonObject(it + ("path" to JsonPrimitive(file.path))).toString(),
                        "Could not restore the memory"
                    ) { ok ->
                        if (ok) restored()
                    }
                }
            }
        )
    }
