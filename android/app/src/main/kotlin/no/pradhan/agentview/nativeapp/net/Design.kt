package no.pradhan.agentview.nativeapp.net

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// shared/protocol.ts ChatRun.design: the build has a design step. path is null until the list of screens is read, and
// `at` changes with every change of what /api/build/design answers.
@Immutable
@Serializable
data class RunDesign(val slug: String = "", val path: String? = null, val at: Double = 0.0)

// shared/protocol.ts BuildDesign: the design of a chat's newest build.
@Immutable
@Serializable
data class BuildDesign(
    val run: String = "",
    val slug: String = "",
    val title: String = "",
    val at: Double = 0.0,
    val step: String = "",
    val path: String? = null,
    val reason: String = "",
    val screens: List<DesignScreen> = emptyList(),
    val shown: ScreenVersion? = null,
    val drawing: List<ScreenVersion> = emptyList()
)

@Immutable
@Serializable
data class ScreenVersion(val screen: String = "", val version: Int = 0)

@Immutable
@Serializable
data class DesignScreen(
    val id: String,
    val name: String = "",
    // "desktop" or "phone".
    val app: String = "",
    // "new", "layout" or "small".
    val change: String = "",
    val why: String = "",
    val designed: Boolean = false,
    val versions: List<DesignVersion> = emptyList(),
    val approved: Int? = null,
    val notes: List<VersionNotes> = emptyList(),
    val undesigned: Boolean = false,
    val built: BuiltScreen? = null,
    val waits: Boolean = false,
    val accepted: Boolean = false,
    val back: SentBack? = null,
    val beforeBuild: List<DesignPicture> = emptyList()
)

@Immutable
@Serializable
data class DesignVersion(
    val version: Int,
    val at: Double = 0.0,
    val summary: String = "",
    val states: List<String> = emptyList(),
    val file: String = "",
    val problem: String? = null
)

@Immutable
@Serializable
data class VersionNotes(val version: Int = 0, val notes: List<DesignNote> = emptyList())

// x and y are percent of the whole page; `under` is the text of the element there and `view` what
// was chosen in the page, empty for the page as it opens.
@Immutable
@Serializable
data class DesignNote(
    val state: String = "",
    val x: Double = 0.0,
    val y: Double = 0.0,
    val under: String = "",
    val text: String = "",
    val view: String = ""
)

@Immutable
@Serializable
data class BuiltScreen(
    val pictures: List<DesignPicture> = emptyList(),
    val differences: List<DesignDifference> = emptyList(),
    val problem: String? = null
)

@Immutable
@Serializable
data class DesignPicture(val state: String = "", val theme: String = "", val file: String = "")

@Immutable
@Serializable
data class DesignDifference(
    val state: String = "",
    val x: Double = 0.0,
    val y: Double = 0.0,
    val text: String = ""
)

@Immutable
@Serializable
data class SentBack(val text: String = "")

// The bodies of POST /api/build/design (shared/protocol.ts DesignAct).
private fun designAct(op: String, build: JsonObjectBuilder.() -> Unit): JsonObject = buildJsonObject {
    put("op", op)
    build()
}

private fun versionAct(op: String, at: ScreenVersion, build: JsonObjectBuilder.() -> Unit = {}) = designAct(op) {
    put("screen", at.screen)
    put("version", at.version)
    build()
}

internal fun JsonObjectBuilder.putNotes(notes: List<DesignNote>) {
    // Written by hand: the encoder leaves out a 0, which is the default.
    val all = notes.map {
        buildJsonObject {
            put("state", it.state)
            put("x", it.x)
            put("y", it.y)
            put("under", it.under)
            put("text", it.text)
        }
    }
    put("notes", JsonArray(all))
}

fun pathAct(path: String) = designAct("path") { put("path", path) }

fun showAct(at: ScreenVersion) = versionAct("show", at)

fun notesAct(at: ScreenVersion, notes: List<DesignNote>) = versionAct("notes", at) { putNotes(notes) }

fun sendAct(at: ScreenVersion, text: String, notes: List<DesignNote>) = versionAct("send", at) {
    put("text", text)
    putNotes(notes)
}

fun approveAct(at: ScreenVersion) = versionAct("approve", at)

fun acceptAct(screen: String) = designAct("accept") { put("screen", screen) }

fun backAct(screen: String, text: String) = designAct("back") {
    put("screen", screen)
    put("text", text)
}
