package no.pradhan.agentview.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.shareIn
import kotlin.coroutines.cancellation.CancellationException

// One field of a state flow, so the screen recomposes only when that field changes. Pass `keys` when `pick` reads
// anything besides the state.
@Composable
fun <T, R> StateFlow<T>.select(vararg keys: Any?, pick: (T) -> R): State<R> {
    val flow = remember(this, *keys) { map(pick).distinctUntilChanged() }
    val initial = remember(this, *keys) { pick(value) }
    return flow.collectAsStateWithLifecycle(initial)
}

@Composable
fun WhileStarted(vararg keys: Any?, block: suspend CoroutineScope.() -> Unit) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, *keys) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED, block) }
}

private const val TICK_MS = 1000L

// The app's only one-second clock: everything that shows time passing or work going on changes in the same frame. It
// runs while something visible watches it.
private object Tick {
    val now = mutableLongStateOf(System.currentTimeMillis())
    val beat = mutableIntStateOf(0)
    private val clock = flow<Nothing> {
        while (true) {
            now.longValue = System.currentTimeMillis()
            beat.intValue++
            delay(TICK_MS)
        }
    }.shareIn(CoroutineScope(SupervisorJob() + Dispatchers.Main), SharingStarted.WhileSubscribed())

    suspend fun run(): Unit = clock.collect {}
}

@Composable
private fun KeepTicking(active: Boolean) = WhileStarted(active) { if (active) Tick.run() }

// The time, once a second while `active`. It never reads older than when it became active.
@Composable
fun rememberNow(active: Boolean): State<Long> {
    KeepTicking(active)
    return remember(active) {
        val from = System.currentTimeMillis()
        if (active) derivedStateOf { maxOf(from, Tick.now.longValue) } else mutableLongStateOf(from)
    }
}

// A number that grows by one each second, for a mark that shows work going on; 0 when motion is off. Read it while
// drawing (drawBehind, graphicsLayer), so only the mark is drawn again.
@Composable
fun rememberBeat(active: Boolean = true): () -> Int {
    val moves = active && !motionOff()
    KeepTicking(moves)
    return remember(moves) { if (moves) ({ Tick.beat.intValue }) else ({ 0 }) }
}

// `value` once it has stayed the same for `ms`, so typing does not redo work on every key.
@Composable
fun <T> rememberSettled(value: T, ms: Long = 200): T {
    var settled by remember { mutableStateOf(value) }
    LaunchedEffect(value) {
        delay(ms)
        settled = value
    }
    return settled
}

// The state of one page request: the last data, the error of the last try, and whether one is running.
data class Loaded<T>(val data: T? = null, val error: String = "", val busy: Boolean = true)

@Composable
fun <T> rememberLoad(vararg keys: Any?, fetch: suspend () -> T): Pair<Loaded<T>, () -> Unit> {
    var tick by remember { mutableIntStateOf(0) }
    var state by remember(*keys) { mutableStateOf(Loaded<T>()) }
    LaunchedEffect(*keys, tick) {
        state = state.copy(error = "", busy = true)
        state = try {
            Loaded(fetch(), "", false)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Loaded(state.data, loadErrorText(e.message?.ifEmpty { null } ?: "Request failed"), false)
        }
    }
    return state to { tick++ }
}
