package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.net.DesignVersion

// A sketch may be drawn again while its task is open.
private const val LOOK_EVERY_MS = 45_000L

// The hub gets a link a moment after it is made, and until then the server knows no such sketch in the task.
private const val LOOK_AGAIN_MS = 1500L
private const val SETTLES_MS = 30_000L
private const val SETTLE_TRIES = 20

sealed interface Got {
    data object Wait : Got
    data object Gone : Got
    data class Here(val sketch: CardSketch) : Got
    data class Failed(val why: String) : Got
}

// A sketch with the version on show.
class Shown(val sketch: CardSketch, val version: DesignVersion)

private fun drawn(s: CardSketch) = s.versions.filter { it.problem == null }

private fun newest(s: CardSketch) = drawn(s).lastOrNull()?.version

@Stable
class SketchState {
    var got by mutableStateOf<Got>(Got.Wait)
        private set

    // An older version that was picked, else the newest shows.
    private var picked by mutableStateOf<Int?>(null)

    // Rises when it is read again after it failed.
    var tries by mutableIntStateOf(0)
        private set

    private val here get() = (got as? Got.Here)?.sketch

    val shown: Shown?
        get() {
            val s = here ?: return null
            val all = drawn(s)
            val version = all.firstOrNull { it.version == picked } ?: all.lastOrNull()
            return version?.let { Shown(s, it) }
        }

    // The versions to pick from, newest first.
    val versions get() = here?.let(::drawn).orEmpty().map { it.version }.reversed()

    // The next version while it is drawn, or after that failed.
    val drawing get() = here?.drawing

    fun pick(version: Int) {
        picked = version
    }

    // A version drawn since shows, also when an older one was picked.
    fun take(s: CardSketch) {
        if (here?.let(::newest) != newest(s)) picked = null
        got = Got.Here(s)
    }

    // One that was read before stays when it cannot be read again.
    private fun fail(why: String) {
        if (got !is Got.Here) got = Got.Failed(why)
    }

    // What the server said, null for no such sketch. False while the hub may not have the link yet.
    fun took(said: Result<CardSketch?>, settling: Boolean): Boolean {
        val sketch = said.getOrNull()
        when {
            sketch != null -> take(sketch)
            said.isFailure -> fail(said.exceptionOrNull()?.message.orEmpty())
            settling -> return false
            else -> got = Got.Gone
        }
        return true
    }

    fun again() {
        got = Got.Wait
        tries++
    }
}

// A screen from the list as a sketch, before the server knows it in the task.
private fun LinkableSketch.asSketch() =
    CardSketch(slug, screen, name, app, versions = listOf(DesignVersion(version, at)))

// The sketches in a task's text. card is null for a new one.
@Stable
internal class TaskSketches(
    private val api: BoardApi,
    private val card: () -> Row?,
    private val project: () -> String?
) {
    private val states = mutableMapOf<SketchKey, SketchState>()

    // The page of a version never changes under the same time.
    private val pages = mutableMapOf<String, String>()

    val owner get() = SketchOwner(card()?.id.orEmpty(), project())

    operator fun get(key: SketchKey) = states.getOrPut(key) { SketchState() }

    fun link(l: LinkableSketch) = get(SketchKey(l.slug, l.screen)).take(l.asSketch())

    // The text of the task changed so lately that the hub may not have it yet.
    private fun settling() = card()?.let { System.currentTimeMillis() - it.updatedAt < SETTLES_MS } == true

    // Puts a line under the text that the task has now, when its page is closed.
    fun linkClosed(store: CodexStore, line: String) {
        val row = card() ?: return
        val text = row.str("text").orEmpty()
        store.update(row, mapOf("text" to withLine(text, text.length, line)))
    }

    suspend fun designs() = api.designs(owner)

    // Reads it now and then, sooner while the hub may not have the link yet.
    suspend fun follow(key: SketchKey) {
        while (true) delay(if (read(key)) LOOK_EVERY_MS else LOOK_AGAIN_MS)
    }

    // Waits while the hub may not have the task yet, or the link of its sketch.
    suspend fun settle(key: SketchKey?) {
        val id = card()?.id ?: return
        repeat(SETTLE_TRIES) {
            val known = when {
                !settling() -> true
                key == null -> designs().isSuccess
                else -> api.sketch(id, key.slug, key.screen).getOrNull() != null
            }
            if (known) return
            delay(LOOK_AGAIN_MS)
        }
    }

    // False while the hub may not have the link yet.
    suspend fun read(key: SketchKey): Boolean {
        val id = card()?.id
        val found = if (id == null) {
            designs().map { all -> all.firstOrNull { it.slug == key.slug && it.screen == key.screen }?.asSketch() }
        } else {
            api.sketch(id, key.slug, key.screen)
        }
        return get(key).took(found, settling())
    }

    // The page of a design in the list, which is kept for when it is linked.
    suspend fun newest(l: LinkableSketch): String {
        val sketch = l.asSketch()
        return page(Shown(sketch, sketch.versions.single()), linked = false)
    }

    // The HTML of a version. The server gives any design in its newest version, and the others once it knows the link.
    suspend fun page(shown: Shown, linked: Boolean = true): String {
        val (s, v) = shown.sketch to shown.version
        val name = "${s.slug}/${s.screen}/${v.version}/${v.at}"
        pages[name]?.let { return it }
        val id = card()?.id
        val early = !linked || (settling() && newest(s) == v.version)
        val got = if (id == null || early) {
            api.designFile(owner, s.slug, s.screen)
        } else {
            api.sketchFile(id, s.slug, s.screen, v.version)
        }
        return got.getOrThrow().decodeToString().also { pages[name] = it }
    }
}
