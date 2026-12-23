package no.pradhan.agentview.nativeapp.chat.design

import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion
import no.pradhan.agentview.nativeapp.net.ScreenVersion
import kotlin.math.abs

// What the design's page says and shows. Cases in shared/fixtures/design-step.json; the desktop's rules are in
// desktop/app/src/design/step/rules.rs. What a build does with an answer is the server's.

enum class DesignStage(val id: String, val label: String) {
    Choose("choose", "Design"),
    Design("design", "Design"),
    Spec("spec", "Spec"),
    Build("build", "Build"),
    Compare("compare", "Compare"),
    Done("done", "Done")
}

fun BuildDesign.stage() = DesignStage.entries.firstOrNull { it.id == step } ?: DesignStage.Done

val DESIGN_STATES = listOf("filled", "empty", "loading", "failed")

fun stateLabel(state: String) = state.replaceFirstChar { it.uppercase() }

// The chat's newest build, when it has a design.
fun designRun(runs: List<ChatRun>, chat: String): ChatRun? =
    runs.lastOrNull { it.chatId == chat && it.kind == "build" }?.takeIf { it.design != null }

private fun counted(n: Int, one: String, many: String) = if (n == 0) null else "$n ${if (n == 1) one else many}"

// "5 screens: 2 new, 2 new layouts, 1 small change"
fun countedScreens(screens: List<DesignScreen>): String {
    if (screens.isEmpty()) return ""
    val count = { change: String -> screens.count { it.change == change } }
    val parts = listOfNotNull(
        counted(count("new"), "new", "new"),
        counted(count("layout"), "new layout", "new layouts"),
        counted(count("small"), "small change", "small changes")
    )
    return "${counted(screens.size, "screen", "screens")}: ${parts.joinToString(", ")}"
}

// What you picked on the page and the server does not show yet: a screen, and one of its versions.
data class Pick(val screen: String, val version: Int? = null)

// What the page shows of a screen.
sealed interface DesignBody {
    data object Choose : DesignBody

    // The built screens under their designs.
    data object Compare : DesignBody

    // An agent draws it.
    data class Drawing(val version: Int) : DesignBody

    // The turn that drew it did not finish.
    data class Unfinished(val version: Int) : DesignBody
    data class Version(val version: DesignVersion) : DesignBody

    // Nothing drawn yet.
    data object Empty : DesignBody
}

fun pickedScreen(d: BuildDesign, pick: Pick?): DesignScreen? {
    val named = { id: String? -> d.screens.firstOrNull { it.id == id && it.designed } }
    // Of a first draft nothing is on show, and the screen drawn next to the one on show is what you wait for.
    val shown = d.shown?.takeIf { s -> d.drawing.isEmpty() || d.drawing.any { it.screen == s.screen } }
    return named(pick?.screen) ?: named(shown?.screen) ?: named(d.drawing.firstOrNull()?.screen)
        ?: d.screens.firstOrNull { it.designed }
}

// The version of a screen that is looked at, also while its next one is drawn. A screen picked by its tab shows its
// newest version, and after the design step the approved one.
fun pickedVersion(d: BuildDesign, s: DesignScreen, pick: Pick?): DesignVersion? {
    val own = pick?.takeIf { it.screen == s.id }
    val n = when {
        own == null -> d.shown?.takeIf { it.screen == s.id }?.version ?: s.approved
        own.version == null && d.stage() != DesignStage.Design -> s.approved
        else -> own.version
    }
    return s.versions.firstOrNull { it.version == n }
        ?: s.versions.lastOrNull { it.problem == null }
        ?: s.versions.lastOrNull()
}

// The version of this screen that is drawn, or was not finished.
fun drawnVersion(d: BuildDesign, s: DesignScreen): Int? = d.drawing.firstOrNull { it.screen == s.id }?.version

fun designBody(d: BuildDesign, running: Boolean, pick: Pick?): DesignBody {
    val s = pickedScreen(d, pick)
    return when {
        d.stage() == DesignStage.Choose -> DesignBody.Choose
        d.stage() == DesignStage.Compare -> DesignBody.Compare
        s == null -> DesignBody.Empty
        else -> screenBody(d, s, running, pick)
    }
}

private fun screenBody(d: BuildDesign, s: DesignScreen, running: Boolean, pick: Pick?): DesignBody {
    val drawn = drawnVersion(d, s)
    val version = pickedVersion(d, s, pick)
    // What you pick stays on show while the next version is drawn, and so does a version that is changed.
    val new = drawn?.takeIf { n -> s.versions.none { it.version == n } }
    val looks = pick != null && pick.screen == s.id && (pick.version == null || pick.version != new)
    return when {
        version != null && (new == null || looks) -> DesignBody.Version(version)
        drawn == null -> DesignBody.Empty
        running -> DesignBody.Drawing(drawn)
        else -> DesignBody.Unfinished(drawn)
    }
}

// What happens to a screen while one of its finished versions is on show.
fun turnNote(d: BuildDesign, running: Boolean, pick: Pick?): String? {
    if (designBody(d, running, pick) !is DesignBody.Version) return null
    val s = pickedScreen(d, pick)
    val n = s?.let { drawnVersion(d, it) }
    return when {
        n == null -> null
        !running -> "Version $n is not finished"
        s.versions.any { it.version == n } -> "Changing version $n"
        else -> "Drawing version $n"
    }
}

// Why a finished version of this screen cannot be approved now. Any other turn leaves Approve open.
fun approveLock(d: BuildDesign, s: DesignScreen, running: Boolean): String? =
    drawnVersion(d, s)?.takeIf { running }?.let { "Approve waits for version $it" }

// The screen to look at once this one is approved: the next that waits for you and is not being drawn.
fun nextScreen(d: BuildDesign, running: Boolean, approved: String): DesignScreen? = d.screens
    .filter { it.designed && it.approved == null && it.versions.isNotEmpty() && it.id != approved }
    .firstOrNull { !running || drawnVersion(d, it) == null }

// The state a version is shown in: the one picked, or its first when it has no such state.
fun shownState(v: DesignVersion, picked: String): String =
    picked.takeIf { it in v.states } ?: v.states.firstOrNull() ?: DESIGN_STATES.first()

fun notesOn(s: DesignScreen, version: Int): List<DesignNote> =
    s.notes.firstOrNull { it.version == version }?.notes.orEmpty()

// How far from a pin a tap still opens its note, in percent of the page.
data class Reach(val x: Double, val y: Double)

fun nearNote(notes: List<DesignNote>, state: String, x: Double, y: Double, reach: Reach): Int? =
    notes.indexOfLast { it.state == state && abs(it.x - x) <= reach.x && abs(it.y - y) <= reach.y }.takeIf { it >= 0 }

// The notes with this one written: a new one last, and a note without text goes.
fun writtenNotes(notes: List<DesignNote>, at: Int?, note: DesignNote): List<DesignNote> {
    val old = at?.takeIf { it in notes.indices }
    return when {
        old == null -> if (note.text.isEmpty()) notes else notes + note
        note.text.isEmpty() -> notes.filterIndexed { i, _ -> i != old }
        else -> notes.mapIndexed { i, n -> if (i == old) n.copy(text = note.text) else n }
    }
}

private fun allApproved(n: Int) = if (n == 1) "The screen is approved" else "All $n screens are approved"

fun designFoot(d: BuildDesign, running: Boolean, screen: DesignScreen?): String {
    val designed = d.screens.filter { it.designed }
    val n = designed.size
    val yes = designed.count { it.approved != null }
    return when (d.stage()) {
        DesignStage.Design -> listOfNotNull(
            if (n == 1 && yes == 0) "Not approved yet" else "$yes of $n approved",
            screen?.let { approveLock(d, it, running) }
        ).joinToString(". ")
        DesignStage.Spec -> allApproved(n) +
            if (running) ". The spec is being written." else ". Build all starts the build."
        else -> "${allApproved(n)}."
    }
}

// The end of the page's title: the step, and in the design step how many screens are approved.
fun stepText(d: BuildDesign): String {
    val designed = d.screens.filter { it.designed }
    val counts = d.stage() == DesignStage.Design && designed.size > 1
    return d.stage().label + if (counts) ", ${designed.count { it.approved != null }} of ${designed.size}" else ""
}

// A turn of the design step or of the spec ended without what it was for, and the body does not say so.
fun isStuck(d: BuildDesign, run: ChatRun): Boolean {
    val asks = run.why.startsWith("Look at ") || run.why.startsWith("Approve the spec")
    val step = d.stage() == DesignStage.Design || d.stage() == DesignStage.Spec
    return step && d.drawing.isEmpty() && run.state == "paused" && !asks
}

fun canApprove(s: DesignScreen, v: DesignVersion) = v.problem == null && v.version != s.approved

private const val APPROVE_WORD = "approve"

// Whether what is typed asks for the next version. An approval or a command is for the server to read.
fun asksForVersion(text: String): Boolean {
    val t = text.trimStart()
    return !t.startsWith(APPROVE_WORD, ignoreCase = true) && !t.startsWith("/")
}

// Whether the box works: the design waits for you.
fun takesAnswers(d: BuildDesign, run: ChatRun, running: Boolean) =
    d.stage() == DesignStage.Design && run.state == "paused" && !running

// "Start design" also stands beside Build all while the spec waits for it.
fun offersDesign(run: ChatRun) = run.design != null && run.state == "paused" && run.why == BUILD_APPROVE

// What the marked path says of itself: the build's own reason, or that you changed it.
fun choiceLabel(d: BuildDesign, path: String): String? = when (d.path) {
    null -> null
    path -> "Picked: ${d.reason}"
    else -> "Your choice"
}

fun startLabel(path: String) = if (path == "design") "Start design" else "Write the spec"

// The page around a design: the state it shows is on its html tag, where the design's own styles read it.
fun designHtml(page: String, state: String) = page.replaceFirst("<html ", "<html data-state=\"$state\" ")

fun versionAt(s: DesignScreen, v: DesignVersion) = ScreenVersion(s.id, v.version)
