package no.pradhan.agentview.nativeapp.chat.build

import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.workspace.specSlug

const val BUILD_TOOL = "mcp__agentview__start_build"

sealed interface BuildCardOpen {
    data class Chat(val id: String) : BuildCardOpen
    data class Session(val id: String) : BuildCardOpen
}

// web BuildCardResume: Build all on a spec waiting for approval, Resume on a paused or blocked build, while its chat
// is open.
data class BuildCardResume(val chat: String, val run: String, val label: String)

data class BuildCardText(
    val title: String,
    val status: String,
    val tasks: String,
    val round: String,
    val open: BuildCardOpen?,
    val found: Boolean,
    val resume: BuildCardResume? = null,
    // The full path of the build's spec once its run has one, for Open spec.
    val spec: String? = null
)

private fun resumeOf(b: SpawnedBuild): BuildCardResume? =
    if (b.chatId != null && b.runId != null && b.state in RESUMABLE) {
        BuildCardResume(b.chatId, b.runId, if (b.state == "approval") "Build all" else "Resume")
    } else {
        null
    }

// web roundOf: the last round, left out while the spec waits or is written, since that round's line is the spec
// agent's own summary, whose task count can be stale beside the count read from the spec's task lines.
private fun roundOf(b: SpawnedBuild) = if (b.state == "approval" || b.state == "spec") "" else b.round.orEmpty()

private val RESUMABLE = setOf("approval", "paused", "needs")

private val STATUS = mapOf(
    "spec" to "Writing spec",
    "approval" to "Waiting for approval",
    "running" to "Running",
    "paused" to "Paused",
    "needs" to "Needs you",
    "done" to "Done",
    "stopped" to "Stopped",
)

private val newChat = Regex("new chat \\(([^)]+)\\)")

private fun taskText(b: SpawnedBuild) = when {
    b.total == 0 -> ""
    b.state == "done" || b.state == "stopped" -> "${b.done} of ${b.total} tasks"
    b.state == "running" || b.state == "needs" || b.state == "paused" -> "Task ${minOf(
        b.done + 1,
        b.total
    )} of ${b.total}"
    else -> "${b.total} tasks"
}

// web buildCardLogic.ts buildCard: the card for the index-th start_build call, matched by the chat id its result names,
// else by order.
fun buildCard(spec: String, request: String, result: String?, index: Int, builds: List<SpawnedBuild>): BuildCardText {
    val title = if (spec.isNotEmpty()) {
        specSlug(spec)
    } else {
        request.split(Regex("\\s+")).filter {
            it.isNotEmpty()
        }.take(REQUEST_WORDS).joinToString(" ")
    }
    val chat = result?.let { newChat.find(it)?.groupValues?.get(1) }
    val build = chat?.let { c -> builds.find { it.chatId == c } } ?: builds.getOrNull(index)
        ?: return BuildCardText(title, result ?: "Starting", "", "", chat?.let { BuildCardOpen.Chat(it) }, false)
    return BuildCardText(
        title,
        STATUS[build.state] ?: build.state,
        taskText(build),
        roundOf(build),
        build.chatId?.let { BuildCardOpen.Chat(it) } ?: BuildCardOpen.Session(build.sessionId),
        true,
        resumeOf(build),
        build.spec,
    )
}

data class BuildRow(
    val sessionId: String,
    val chatId: String?,
    val title: String,
    val status: String,
    val needs: Boolean,
    val meta: String,
    val spec: String? = null,
    val resume: BuildCardResume? = null
)

fun openBuilds(builds: List<SpawnedBuild>) = builds.filter { it.state != "done" && it.state != "stopped" }

// web buildCardLogic.ts buildRows: every build a chat started, finished ones too, as rows in the build bar with Build
// all or Resume.
fun buildRows(builds: List<SpawnedBuild>) = builds.map { b ->
    BuildRow(
        b.sessionId,
        b.chatId,
        b.title.ifEmpty {
            "Build"
        },
        STATUS[b.state] ?: b.state,
        b.state == "needs" || b.state == "approval",
        listOf(
            taskText(b),
            roundOf(b)
        ).filter {
            it.isNotEmpty()
        }.joinToString(" · "),
        b.spec,
        resumeOf(b)
    )
}

private const val REQUEST_WORDS = 6

// The build bar's header row, which folds the bar: "1 build", "3 builds".
fun buildsTitle(n: Int) = if (n == 1) "1 build" else "$n builds"
