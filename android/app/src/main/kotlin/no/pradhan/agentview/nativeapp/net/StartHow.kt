package no.pradhan.agentview.nativeapp.net

import kotlinx.serialization.Serializable

// shared/protocol.ts StartHow.
@Serializable
data class StartHow(
    val place: String? = null,
    val start: String? = null,
    val mode: String? = null,
    val review: Boolean? = null,
    val style: String? = null,
    val model: String? = null,
    val effort: String? = null
) {
    // These choices, and the other's where nothing was chosen.
    fun over(o: StartHow) = StartHow(
        place ?: o.place,
        start ?: o.start,
        mode ?: o.mode,
        review ?: o.review,
        style ?: o.style,
        model ?: o.model,
        effort ?: o.effort
    )
}

// GET /api/new-chat: `how` is as in the last chat of the folder, and `copies` whether chats there can have their own.
@Serializable
data class NewChatInfo(val provider: String? = null, val copies: Boolean = false, val how: StartHow = StartHow())

// GET /api/folders: the names of the folders in one, without `parent` in the home folder.
@Serializable
data class FolderList(val path: String, val parent: String? = null, val folders: List<String> = emptyList())
