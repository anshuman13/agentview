package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.coroutines.test.TestScope
import no.pradhan.agentview.nativeapp.codex.AssistantRemote
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.HOUR_MS
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SearchRecent
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.Unsaved
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.item
import no.pradhan.agentview.nativeapp.codex.sheets.TaskCtx
import no.pradhan.agentview.nativeapp.codex.sheets.TaskDraft
import no.pradhan.agentview.nativeapp.codex.sheets.TaskMoves
import no.pradhan.agentview.nativeapp.codex.sheets.TaskPage
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.net.Writes
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId
import kotlin.coroutines.EmptyCoroutineContext

private fun task(title: String, at: Long? = null, profile: String = WORK, vararg extra: Pair<String, Any?>) =
    item(title, "open", at, profile, "title" to title, *extra)

private fun ask(title: String, who: String, vararg extra: Pair<String, Any?>) =
    task(title, null, WORK, "source" to "slack", "people" to "$who · DM", *extra)

// Every group, with more rows than it shows where it has a limit.
private val LIST = listOf(
    task("Renew the parking permit", NOW - 6 * DAY_MS, PERSONAL),
    task("Send the travel receipts", NOW - 3 * DAY_MS),
    task("Order new badges", NOW - 2 * DAY_MS),
    task("Reply to the venue", NOW - HOUR_MS),
    task("Plan the talk ~2h", NOW + 3 * HOUR_MS, extra = arrayOf("text" to "- [x] Outline\n- [ ] Slides\n- [ ] Notes")),
    ask("Can the rollout start on a Monday, or later in the week?", "Ada Lovelace", "draft" to "Yes, on Monday."),
    ask("Share the numbers for the new shops", "Alan Turing"),
    ask("Book a room", "Grace Hopper"),
    task("Water the plants", NOW + 2 * DAY_MS, PERSONAL, "text" to "Repeats: every monday 09:00"),
    task("Read the draft contract"),
    task("Sign the lease", NOW + 4 * DAY_MS, extra = arrayOf("assignee" to "Bob"))
)

private val FULL = task(
    "Pay the rent for the workshop ~30m",
    NOW + DAY_MS,
    PERSONAL,
    "text" to "Repeats: every month 09:00\nUse the **shared** card, see https://docs.example.com/rent\n" +
        "- [x] Check the amount\n- [ ] Send the receipt to Ada"
)

private val TITLE_ONLY = task("Call the bank")

private object NoRemote : AssistantRemote {
    override suspend fun autopilot(patch: String?) = ""
    override suspend fun replyHistory(who: String) = ""
    override suspend fun sendReply(id: String, edited: Boolean, text: String?) = ""
    override suspend fun skipAsk(id: String) = Unit
}

// The Tasks list with all its groups and a task's page, full and with only a title, on Roborazzi goldens in
// src/test/screenshots; docs/macs.md says how to record them.
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class TasksScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private val store =
        CodexStore(TestScope(), { _, _ -> "" }, { "" }, { true }, {}, { NOW }, EmptyCoroutineContext, null)
    private val actions = TaskActions(store, { _, _ -> }) { NOW }

    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun list() {
        show {
            PageHeader("Tasks", onMenu = {}) { IconBtn("search", "Search tasks", {}) }
            TasksPage(
                CodexState(LIST, loaded = true),
                null,
                NOW,
                actions,
                TaskSearch(false, "", {}, SearchRecent()) {},
                TaskPicks(null) {},
                TaskLinks({}, {})
            )
        }
        snap("tasks_list", "From earlier days")
    }

    @Test fun fullTask() {
        val page = page(FULL, "Weekly sync")
        show { page() }
        snap("task_full", "shared")
    }

    @Test fun titleOnly() {
        val page = page(TITLE_ONLY, null)
        show { page() }
        snap("task_title_only", "Call the bank")
    }

    private fun page(row: Row, from: String?): @Composable () -> Unit {
        store.add(row)
        val kept = Unsaved(FakeKv())
        val draft = TaskDraft(HeldField(store, kept, row, "title"), HeldField(store, kept, row, "text"))
        val replies = ReplyOps(NoRemote, Writes(TestScope(), { false }, {}), store) { _, _ -> }
        val ctx = TaskCtx(row, draft, from, NOW, false, actions, replies)
        val moves = TaskMoves({ row }, {}, {}, {}, if (from == null) null else ({}), {})
        return { TaskPage(ctx, moves) }
    }

    private fun show(content: @Composable () -> Unit) = rule.setContent {
        AgentViewTheme(theme) {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                Column(Modifier.fillMaxSize().background(av.bg)) { content() }
            }
        }
    }

    // Light, dark and large text; shown is text that is there once the page has drawn.
    private fun snap(name: String, shown: String) {
        rule.waitUntilAtLeastOneExists(hasText(shown, substring = true))
        for (t in listOf("light", "dark")) shoot("${name}_$t", t, 1f)
        shoot("${name}_large_dark", "dark", LARGE)
    }

    private fun shoot(name: String, t: String, size: Float) {
        theme = t
        scale = size
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/$name.png")
    }

    private companion object {
        const val LARGE = 1.3f
    }
}
