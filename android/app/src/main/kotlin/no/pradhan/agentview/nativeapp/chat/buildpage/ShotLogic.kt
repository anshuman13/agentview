package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.chat.design.PHONE_TALL
import no.pradhan.agentview.nativeapp.chat.design.PHONE_WIDE
import no.pradhan.agentview.nativeapp.chat.design.pictureOf
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.DesignPicture
import no.pradhan.agentview.nativeapp.net.PlanScreen
import no.pradhan.agentview.nativeapp.ui.Tokens

// Which picture stands for a screen.

enum class ShotFrom { Plan, Build }

// owner: the slug of the plan or the id of the build that has the file. at: when it changed, because a new picture
// keeps its name.
@Immutable
data class Shot(
    val from: ShotFrom,
    val chat: String,
    val owner: String,
    val file: String,
    val at: Double,
    val label: String,
    val phone: Boolean = false,
    val state: String = DESIGN_STATES.first()
) {
    val key get() = listOf(from, chat, owner, file, at, state).joinToString("|")

    // Drawn, in HTML; else a picture.
    val isDrawing get() = file.endsWith(".html")
}

// The drawing of a screen in the plan, else what it looks like today; null without either.
fun planShot(chat: String, plan: BuildPlan, s: PlanScreen): Shot? {
    val drawn = s.versions.firstOrNull { it.version == s.version && it.problem == null }
    val file = drawn?.file ?: s.now ?: s.picture ?: return null
    return Shot(
        ShotFrom.Plan,
        chat,
        plan.slug,
        file,
        drawn?.at ?: plan.at,
        if (drawn == null) "${s.name} today" else "Drawing of ${s.name}",
        s.app == "phone",
        drawn?.states?.firstOrNull() ?: DESIGN_STATES.first()
    )
}

// The approved drawing of a screen of the build.
fun drawingShot(chat: String, build: String, s: BuildScreen, state: String? = null): Shot? = s.drawing?.let { d ->
    val shown = state?.takeIf { it in d.states } ?: d.states.firstOrNull() ?: DESIGN_STATES.first()
    val label = "Drawing of ${s.name}"
    Shot(ShotFrom.Build, chat, build, d.file, d.version.toDouble(), label, s.app == "phone", shown)
}

// The built screen, null before it has a picture.
fun realShot(chat: String, build: String, s: BuildScreen, dark: Boolean, state: String? = null): Shot? {
    val real = s.real ?: return null
    return pictureShot(chat, build, s, real.pictures, dark, state)?.copy(at = real.at, label = "${s.name}, built")
}

private fun pictureShot(
    chat: String,
    build: String,
    s: BuildScreen,
    pictures: List<DesignPicture>,
    dark: Boolean,
    state: String?
): Shot? {
    val shown = state ?: pictures.firstOrNull()?.state.orEmpty()
    val picture = pictureOf(pictures, shown, dark) ?: return null
    val label = "${s.name} before the build"
    return Shot(ShotFrom.Build, chat, build, picture.file, 0.0, label, s.app == "phone", shown)
}

// What a part or a row shows of a screen: the real one, else its drawing, else the screen from before the build.
fun buildShot(chat: String, build: String, s: BuildScreen, dark: Boolean): Shot? =
    realShot(chat, build, s, dark) ?: drawingShot(chat, build, s) ?: pictureShot(chat, build, s, s.before, dark, null)

// The frames a plan's pictures stand in. Beside each other they are equally tall, so a screen of the desktop shows its
// left part; all of it is in the large picture.
internal enum class ShotSize(val phone: Dp, val desktop: Dp, val tall: Dp) {
    Look(Tokens.spark + Tokens.buttonMd, Tokens.spark + Tokens.buttonMd, Tokens.menuMin + Tokens.sp8),
    Large(
        Tokens.menuMin - Tokens.sp4,
        Tokens.fieldW + Tokens.sp20,
        (Tokens.menuMin - Tokens.sp4) * (PHONE_TALL / PHONE_WIDE)
    )
}
