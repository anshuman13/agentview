package no.pradhan.agentview.nativeapp.chat.composer

// The files of a message as rows: the ones that are there, by their marks, and the ones on their way. The Mac has the
// same (`composer/file_rules.rs`), and both read `shared/fixtures/file-rows.json`.

// What the server takes (`server/src/http/body.ts`).
internal const val MAX_FILE_BYTES = 100_000_000L

// A picked file as its mark, null when it did not go. large: it is over the limit.
internal class Attached(val mark: String?, val large: Boolean = false)
private const val ROWS = 3
private val STAMP = Regex("^\\d{4}(-\\d\\d){5}-[0-9a-f]{6}-")

// A Large file is over the limit: it is never sent, and the message goes without it.
internal enum class FileState { Ready, Uploading, Failed, Large }

internal fun stateOf(size: Long) = if (size > MAX_FILE_BYTES) FileState.Large else FileState.Uploading

// A file on its way: before is how many files of the message stand before it that are there already.
internal data class OnItsWay(val id: Int, val before: Int, val name: String, val image: Boolean, val state: FileState)

// mark is its place in the marks, null while it is on its way with an id.
internal data class FileRow(
    val mark: Int?,
    val id: Int?,
    val name: String,
    val image: Boolean,
    val state: FileState
)

// All files in the order they were picked.
internal fun fileRows(marks: List<String>, coming: List<OnItsWay>): List<FileRow> {
    val left = ArrayDeque(coming)
    val out = mutableListOf<FileRow>()
    val take = { left.removeFirst().let { out += FileRow(null, it.id, it.name, it.image, it.state) } }
    marks.forEachIndexed { i, m ->
        while (left.isNotEmpty() && left.first().before <= i) take()
        out += FileRow(i, null, markName(m), m.startsWith("[Image"), FileState.Ready)
    }
    while (left.isNotEmpty()) take()
    return out
}

// The name the file had, without the date and code the server puts in front.
internal fun markName(mark: String) =
    mark.substringAfter(": ").removeSuffix("]").substringAfterLast('/').replace(STAMP, "")

// The message waits while one of them is on its way or failed.
internal fun holds(files: List<FileRow>) =
    files.any { it.state == FileState.Uploading || it.state == FileState.Failed }

// What a row says. A file that is there says so only while the message waits for another.
internal fun says(state: FileState, holds: Boolean) = when (state) {
    FileState.Ready -> if (holds) "Ready" else ""
    FileState.Uploading -> "Uploading"
    FileState.Failed -> "Not uploaded"
    FileState.Large -> "Too large"
}

// The files in the box, three at most. One that went wrong is always among them.
internal fun inBox(files: List<FileRow>): List<FileRow> {
    val (wrong, rest) = files.indices.partition {
        files[it].state == FileState.Failed || files[it].state == FileState.Large
    }
    return (wrong + rest).take(ROWS).sorted().map { files[it] }
}

// The line under them that opens the rest, with what a file only seen there still does.
internal fun moreFiles(files: List<FileRow>): Pair<String, String>? {
    if (files.size <= ROWS) return null
    val busy = { some: List<FileRow> -> some.any { it.state == FileState.Uploading } }
    val state = if (busy(files) && !busy(inBox(files))) says(FileState.Uploading, true) else ""
    return "All ${files.size} files" to state
}
