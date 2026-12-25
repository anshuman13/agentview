package no.pradhan.agentview.nativeapp.net

import androidx.compose.runtime.Immutable
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// The plan and the build of a chat on the build engine (shared/protocol.ts). Every field has a default, so a server
// that says more or less still reads.

// SessionInfo.plan: the plan written or changed last in the chat. A new `at` says to read it again.
@Immutable
@Serializable
data class SessionPlan(val slug: String = "", val at: Double = 0.0)

@Immutable
@Serializable
data class BuildPlan(
    val slug: String = "",
    val title: String = "",
    val goal: String = "",
    val at: Double = 0.0,
    // What Build all sends back.
    val rev: String = "",
    // The path of the full spec.
    val spec: String = "",
    val parts: List<PlanPart> = emptyList(),
    val decisions: List<PlanDecision> = emptyList(),
    val untouched: List<String> = emptyList(),
    val note: String? = null,
    // The command that checks each merge.
    val check: String? = null,
    // No build of the project was started with this check command before.
    val newCheck: Boolean = false,
    val tasks: Int = 0,
    // Why Build all has to wait.
    val waits: String? = null,
    val approved: Boolean = false,
    val started: Boolean = false,
    // What its build would look for with Find more work, for you to change.
    val more: String = "",
    // What Build overnight still has to ask, one at a time.
    val before: List<NightQuestion> = emptyList(),
    // The Mac runs on its battery now.
    val battery: Boolean = false
)

// BuildNightQuestion in shared/protocol.ts. kind: "check", "command" or "question", which also takes your own words.
// task: the place of the task that needs it, and part the id of its part.
@Immutable
@Serializable
data class NightQuestion(
    val id: String = "",
    val kind: String = "",
    val task: Int? = null,
    val part: String? = null,
    val needs: BuildNeeds = BuildNeeds()
)

// What the agent decided by itself, each in one sentence.
@Immutable
@Serializable
data class PlanDecision(val id: String = "", val what: String = "", val why: String = "")

@Immutable
@Serializable
data class PlanPart(
    val id: String = "",
    val name: String = "",
    // One line on what you will notice.
    val notice: String = "",
    val screens: List<PlanScreen> = emptyList(),
    val tasks: List<PlanTask> = emptyList()
)

// done: its work is committed. Only in a build.
@Immutable
@Serializable
data class Subtask(val name: String = "", val what: String = "", val done: Boolean = false)

// n: its place in the spec's list, which is the order they are built in. screens and after are ids.
@Immutable
@Serializable
data class PlanTask(
    val n: Int = 0,
    val id: String = "",
    val name: String = "",
    // Its text, in markdown.
    val what: String = "",
    // The pieces its one agent builds, in this order.
    val subtasks: List<Subtask> = emptyList(),
    val screens: List<String> = emptyList(),
    val after: List<String> = emptyList(),
    val done: String = ""
)

// The files are names for Hub.planFile.
@Immutable
@Serializable
data class PlanScreen(
    val id: String = "",
    val name: String = "",
    // "desktop" or "phone".
    val app: String = "",
    // "new", "layout" or "small".
    val change: String = "",
    val why: String = "",
    // The version of the plan, none for a small change without a drawing.
    val version: Int? = null,
    val versions: List<DesignVersion> = emptyList(),
    // Your notes that are not sent yet.
    val notes: List<VersionNotes> = emptyList(),
    val picture: String? = null,
    // The screen as it is today.
    val now: String? = null
)

// A build in the list of the chat's builds. state: "waiting" for another build of the chat, "running", "pausing",
// "paused", "stopped" or "done".
@Immutable
@Serializable
data class BuildSummary(
    val id: String = "",
    val title: String = "",
    val state: String = "",
    val needsYou: Boolean = false,
    val done: Int = 0,
    val total: Int = 0,
    val startedAt: Long = 0,
    val endedAt: Long? = null
)

// BuildView in shared/protocol.ts: the summary's fields and the rest of one build.
@Immutable
@Serializable
data class EngineBuild(
    val id: String = "",
    val title: String = "",
    val state: String = "",
    val needsYou: Boolean = false,
    val done: Int = 0,
    val total: Int = 0,
    val startedAt: Long = 0,
    val endedAt: Long? = null,
    // Every build of the chat, oldest first.
    val builds: List<BuildSummary> = emptyList(),
    val spec: String = "",
    // The slug of its plan.
    val plan: String? = null,
    // One line: what runs and what comes next.
    val now: String = "",
    val parts: List<BuildPart> = emptyList(),
    val tasks: List<BuildTask> = emptyList(),
    val running: List<Int> = emptyList(),
    val next: List<Int> = emptyList(),
    val screens: List<BuildScreen> = emptyList(),
    val steps: List<BuildStep> = emptyList(),
    val problems: List<BuildProblem> = emptyList(),
    val result: BuildEnd? = null,
    // The weekly limit is reached, so nothing can be sent back.
    val full: BuildFull? = null,
    val check: String? = null,
    val until: Long? = null,
    val auto: Boolean = false,
    val helpers: Int = 0,
    // Everything that waits for you, in the order to show it.
    val questions: List<BuildAsk> = emptyList(),
    // Why one with a stop time ended or does not go on, or what it still builds after that time.
    val why: String? = null,
    // What it looks for when all is built before the stop time.
    val more: String? = null,
    // What happened by the clock, oldest first.
    val night: List<NightEvent> = emptyList()
)

// feature: the one it is about. look: it is about the search for more work.
@Immutable
@Serializable
data class NightEvent(val at: Long = 0, val text: String = "", val feature: String? = null, val look: Boolean = false)

// Why something was not built. from: when it can go on. out: you left it out. removed: it was built, and you had it
// taken out again. acts: "build_rest" and "set_aside".
@Immutable
@Serializable
data class NotBuilt(
    val why: String = "",
    val from: Double? = null,
    val out: Boolean = false,
    val removed: Boolean = false,
    val acts: List<String> = emptyList()
)

// The build found the feature by itself, for this reason. plan: it stayed a plan, with this slug.
@Immutable
@Serializable
data class FoundWork(val why: String = "", val plan: String? = null)

// A feature of the build. A build without a plan has one without a name. text: what it does. state: "waiting",
// "running", "paused" or "done". screens: the ids of its screens. works: what works now.
@Immutable
@Serializable
data class BuildPart(
    val id: String = "",
    val name: String = "",
    val text: String = "",
    val state: String = "",
    val done: Int = 0,
    val tasks: List<Int> = emptyList(),
    val screens: List<String> = emptyList(),
    val works: List<String> = emptyList(),
    val found: FoundWork? = null,
    val notBuilt: NotBuilt? = null
)

// What a task or a build asks you. Without answers you write one. command: what it wants to run, whole.
@Immutable
@Serializable
data class BuildNeeds(
    val text: String = "",
    val example: String? = null,
    val command: String? = null,
    val answers: List<NeedsAnswer> = emptyList()
)

@Immutable
@Serializable
data class NeedsAnswer(val text: String = "", val result: String = "")

// BuildQuestion in shared/protocol.ts. kind: "check" for the check command, where the spec names `line` or none, "task"
// or "step" for a blocked one, or "request" for a permission or question in the chat's pending ones.
@Immutable
@Serializable
data class BuildAsk(
    val kind: String = "",
    val task: Int? = null,
    val line: String? = null,
    val request: String? = null,
    val needs: BuildNeeds = BuildNeeds()
)

// result: "done", "lost", "replaced" or "stopped". Without `end` it is the one that works.
@Immutable
@Serializable
data class BuildTry(val n: Int = 0, val start: Long = 0, val end: Long? = null, val result: String? = null)

@Immutable
@Serializable
data class BuildTask(
    // Its place in the spec's list, from 1.
    val n: Int = 0,
    val text: String = "",
    // "waiting", "building", "paused", "ready", "merging", "blocked", "aside" or "done".
    val state: String = "",
    // Why it waits.
    val why: String? = null,
    val after: List<Int> = emptyList(),
    val files: List<String> = emptyList(),
    val needs: BuildNeeds? = null,
    val summary: String? = null,
    // What you can do now.
    val works: String? = null,
    val commits: List<String> = emptyList(),
    val tries: List<BuildTry> = emptyList(),
    // The id of a permission request of its agent in the chat's pending ones.
    val request: String? = null,
    // It mends what the check, the review or you found wrong.
    val fix: BuildFix? = null,
    // What it does and how it is checked, in markdown.
    val what: String = "",
    val subtasks: List<Subtask> = emptyList(),
    val done: String = "",
    val notBuilt: NotBuilt? = null
)

// task: the one whose screen it mends.
@Immutable
@Serializable
data class BuildFix(val task: Int? = null)

// What is still wrong with a feature that is done. serious: the build tried to fix it. task: the one whose screen it
// is.
@Immutable
@Serializable
data class BuildProblem(
    val id: String = "",
    val texts: List<String> = emptyList(),
    val serious: Boolean = false,
    val feature: String? = null,
    val task: Int? = null
)

@Immutable
@Serializable
data class BuildFull(val from: Double? = null)

// A step after the last task. n is over 1000 and opens as a task does, apart from the check, which has no agent.
@Immutable
@Serializable
data class BuildStep(
    val n: Int = 0,
    // "check", "review", "compare", "look" for more work or "recap".
    val kind: String = "",
    // The id of the feature a check or review is about.
    val feature: String? = null,
    val name: String = "",
    // "running", "blocked" or "done".
    val state: String = "",
    val problem: String? = null,
    // Of a check that is done: "passed", "failed" or "none".
    val result: String? = null,
    val needs: BuildNeeds? = null,
    val tries: List<BuildTry> = emptyList(),
    val request: String? = null
)

// A screen the build changes. The files are names for Hub.buildFile.
@Immutable
@Serializable
data class BuildScreen(
    val id: String = "",
    val name: String = "",
    val app: String = "",
    val change: String = "",
    val why: String = "",
    // The id of its part.
    val part: String? = null,
    val tasks: List<Int> = emptyList(),
    val drawing: ScreenDrawing? = null,
    // From before the build, for a change without a drawing.
    val before: List<DesignPicture> = emptyList(),
    val real: RealScreen? = null,
    val compared: ComparedScreen? = null,
    val accepted: Boolean = false,
    val back: ScreenBack? = null
)

@Immutable
@Serializable
data class ScreenDrawing(val version: Int = 0, val file: String = "", val states: List<String> = emptyList())

// A new picture keeps its file name, so `at` belongs in every key of it.
@Immutable
@Serializable
data class RealScreen(val at: Double = 0.0, val pictures: List<DesignPicture> = emptyList())

@Immutable
@Serializable
data class ComparedScreen(val differences: List<DesignDifference> = emptyList(), val problem: String? = null)

// It is built again with this note and what the review found. task: once the build has it.
@Immutable
@Serializable
data class ScreenBack(
    val text: String = "",
    val differences: List<DesignDifference> = emptyList(),
    val task: Int? = null
)

// BuildResult in shared/protocol.ts.
@Immutable
@Serializable
data class BuildEnd(
    val parts: List<EndPart> = emptyList(),
    val left: List<LeftOver> = emptyList(),
    val unchecked: List<String> = emptyList()
)

// now: what you can do. tryIt: how to try it.
@Immutable
@Serializable
data class EndPart(val id: String = "", val now: String? = null, @SerialName("try") val tryIt: String? = null)

@Immutable
@Serializable
data class LeftOver(val title: String = "", val detail: String? = null, val task: Int? = null)

// A line of the engine's history.
@Immutable
@Serializable
data class BuildDecision(val at: Long = 0, val task: Int? = null, val did: String = "", val why: String = "")

// What a task's agent did, newest last. earlier: how many events come before these. session: the agent's own.
@Immutable
data class BuildTranscript(val events: List<ChatEvent>, val earlier: Int, val session: String? = null)

private fun act(op: String, build: JsonObjectBuilder.() -> Unit = {}): JsonObject = buildJsonObject {
    put("op", op)
    build()
}

// The bodies of POST /api/build/plan (PlanAct).
object PlanActs {
    // Asks for a change to the plan, a part, or the drawing of a screen. Without notes the unsent ones of that drawing
    // go along.
    fun change(text: String, part: String? = null, screen: String? = null, notes: List<DesignNote>? = null) =
        act("change") {
            if (part != null) put("part", part)
            if (screen != null) put("screen", screen)
            put("text", text)
            if (notes != null) putNotes(notes)
        }

    // The unsent notes of one version, in place of those kept before.
    fun notes(at: ScreenVersion, notes: List<DesignNote>) = act("notes") {
        put("screen", at.screen)
        put("version", at.version)
        putNotes(notes)
    }

    // Build all, for the plan on show. until: HH:MM for Build overnight, and more what to look for once all is built.
    fun approve(plan: BuildPlan, until: String? = null, more: String? = null) = act("approve") {
        put("rev", plan.rev)
        if (until == null) return@act
        val night = buildJsonObject {
            put("until", until)
            if (more != null) put("more", more)
        }
        put("night", night)
    }

    // The answer to one of `before`.
    fun settle(question: String, answer: String) = act("settle") {
        put("question", question)
        put("answer", answer)
    }
}

// The bodies of POST /api/build/run (BuildAct).
object BuildActs {
    fun answer(task: Int, text: String) = act("answer") {
        put("task", task)
        put("text", text)
    }

    // To the task's agent.
    fun message(task: Int, text: String) = act("message") {
        put("task", task)
        put("text", text)
    }

    // The answer about the check command.
    fun check(line: String?, run: Boolean) = act("check") {
        if (line != null) put("line", line)
        put("run", run)
    }

    // Leaves one of the build's problems as it is, or has it fixed again.
    fun problem(id: String, again: Boolean) = act("problem") {
        put("id", id)
        put("again", again)
    }

    // A screen without a difference needs a note.
    fun sendBack(screen: String, text: String) = act("send_back") {
        put("screen", screen)
        put("text", text)
    }

    fun setAside(task: Int) = act("set_aside") { put("task", task) }

    // What is not done of a feature, or a plan the build found.
    fun leaveOut(feature: String) = act("set_aside") { put("feature", feature) }

    // Takes out what the build found by itself and has built.
    fun remove(feature: String) = act("remove") { put("feature", feature) }

    // Everything that was not built. What failed is tried again.
    fun buildRest() = act("build_rest")

    fun startOver(task: Int) = act("start_over") { put("task", task) }

    fun add(text: String) = act("add") { put("text", text) }

    // After the tasks that run. With a feature its agents stop at once.
    fun pause(feature: String? = null) = act("pause") { if (feature != null) put("feature", feature) }

    // Without a feature, where the build stopped.
    fun resume(feature: String? = null) = act("resume") { if (feature != null) put("feature", feature) }

    fun stop() = act("stop")

    fun helpers(n: Int) = act("set") { put("helpers", n) }

    // until: HH:MM, or null for none.
    fun until(time: String?) = act("set") { put("until", time?.let(::JsonPrimitive) ?: JsonNull) }
}
