package no.pradhan.agentview.nativeapp.codex

import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.codex.jobs.NewRoutineSheet
import no.pradhan.agentview.nativeapp.codex.jobs.RoutineForm
import no.pradhan.agentview.nativeapp.codex.jobs.RoutineNav
import no.pradhan.agentview.nativeapp.codex.jobs.RoutinesPage
import no.pradhan.agentview.nativeapp.codex.jobs.told
import no.pradhan.agentview.nativeapp.codex.memory.MemoryScreen
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.now
import no.pradhan.agentview.nativeapp.codex.wiki.LibraryNav
import no.pradhan.agentview.nativeapp.codex.wiki.LibrarySheets
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.codex.wiki.WikiIndexPage
import no.pradhan.agentview.nativeapp.codex.wiki.WikiPageView
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val WAIT_MS = 10_000L
private const val LARGE = 1.3f
private const val HOURS = 3_600_000L
private const val SLACK = """{"config":{"enabled":true},"mode":"drafts","covered":["rollout"],"replies":[]}"""
private const val FOLDERS = """[{"path":"/repo/shop","files":[
    {"path":"/repo/shop/CLAUDE.md","name":"CLAUDE.md"},{"path":"/a/memory/tests.md","name":"tests"}]}]"""

private fun row(table: String, id: String, vararg f: Pair<String, Any?>) =
    Row(table, id, WORK, updatedAt = now, f = f.associate { (k, v) -> k to toJson(v) })

private fun page(id: String, title: String, section: String) =
    row("pages", id, "title" to title, "section" to section, "state" to "live")

private val LIBRARY = CodexState(
    pages = listOf(
        page("overview", "Overview", "overview"),
        page("rollout", "Shop rollout", "Projects"),
        page("training", "Shop training", "Projects"),
        page("badges", "Badges", "Projects"),
        page("ada", "Ada Lovelace", "People"),
        page("grace", "Grace Hopper", "People"),
        page("pos", "Point of sale", "Domain")
    ),
    facts = listOf(
        row("facts", "f1", "text" to "The rollout starts 11 January", "page_id" to "rollout", "state" to "proposed"),
        row("facts", "f2", "text" to "Twelve shops open", "page_id" to "rollout", "state" to "proposed"),
        row("facts", "f3", "text" to "Grace leads the training", "page_id" to "grace", "state" to "proposed")
    ),
    loaded = true
)

private fun job(id: String, name: String, schedule: String, on: Int = 1, next: Long? = at("08:00", 23)) = row(
    "jobs",
    id,
    "name" to name,
    "schedule" to schedule,
    "prompt" to "Do it",
    "enabled" to on,
    "next_run_at" to next.takeIf { on == 1 }
)

private val ROUTINES = CodexState(
    jobs = listOf(
        job("brief", "Morning briefing", "weekdays 07:30"),
        job("orders", "Check the badge orders", "*/30 8-17 * * *"),
        job("prs", "PR review digest", "weekdays 08:00"),
        job("quarter", "Quarter report", "0 9 1 1,4,7,10 *"),
        job("backup", "Backup check", "daily 06:00", on = 0),
        job("room", "Book the big room", "once 2026-12-21 09:00", on = 0)
    ),
    runs = listOf(
        row(
            "runs",
            "r1",
            "job_id" to "prs",
            "status" to "error",
            "output" to "Could not start: connect refused",
            "started_at" to at("08:00"),
            "finished_at" to at("08:01")
        ),
        row("runs", "r2", "job_id" to "room", "status" to "ok", "started_at" to at("09:00", 21))
    ),
    loaded = true
)

// The Memory page reads the real clock, so its memories are hours or months old, never days.
private fun memories(): List<Row> {
    val real = System.currentTimeMillis()
    val source = """[{"kind":"chat","label":"Fix the login bug"}]"""
    fun memory(id: String, text: String, hours: Int, vararg f: Pair<String, Any?>) =
        row("facts", id, "text" to text, "at" to real - hours * HOURS, "state" to "live", *f)
    return listOf(
        memory("learn:1", "Run the login tests before every commit", 2, "state" to "proposed", "sources" to source),
        memory("learn:2", "The shop app has no dark icons", 5, "state" to "proposed"),
        memory("m1", "Write numbers with a space, as in 12 000", 3, "pinned" to real),
        memory("m2", "Meetings end five minutes early", 4, "sources" to source),
        memory("m3", "Ada decides on the rollout dates", 5),
        memory("m4", "Training is on Mondays", 24 * 150),
        memory("m5", "Use the old label printer", 6, "state" to "retired")
    )
}

// The rollout page also with claims the agent uses, one of them contested.
private val ROLLOUT = LIBRARY.copy(
    facts = LIBRARY.facts + listOf(
        row(
            "facts",
            "f4",
            "text" to "The first twelve shops get help on site for two weeks, then by phone",
            "page_id" to "rollout",
            "sources" to """[{"kind":"meeting","label":"Rollout planning"}]""",
            "at" to now - 5 * HOURS
        ),
        row(
            "facts",
            "f5",
            "text" to "Training is on 8 January",
            "page_id" to "rollout",
            "contested" to """{"by":"Ada","note":"Ada said 9 January","at":$now}""",
            "at" to now - 7 * HOURS
        )
    )
)

private val SEARCHED = LIBRARY.copy(
    items = listOf(
        HomeFixture.item("invite", "Invite the first twelve shops", "at" to at("09:00", 21)),
        HomeFixture.item("shops", "Call the shops in Bergen", "status" to "done")
    ),
    meetings = listOf(HomeFixture.meeting("shops", "Lunch with the shops team", at("11:30", 23), at("12:15", 23)))
)

// The Library and a page of it, Search, Routines, a new routine, Memory, and a memory to approve in Go through.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class PagesScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var fixture: ChatFixture
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)
    private var form by mutableStateOf(RoutineForm())

    // A new page for each picture, so none starts where the one before was.
    private var shot by mutableStateOf("")

    @Before fun open() {
        codexZone = HomeFixture.zone
        val app = RuntimeEnvironment.getApplication()
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        val answers = mapOf("/api/assistant/autopilot" to SLACK, "/api/memory/folders" to FOLDERS)
        fixture = ChatFixture(answers, readOnly = false)
    }

    @After fun close() = fixture.close()

    private fun show(page: @Composable () -> Unit) = rule.setContent {
        AgentViewTheme(theme) {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                Box(Modifier.fillMaxSize().background(av.bg)) { key(shot) { page() } }
            }
        }
    }

    private fun waitFor(text: String) = rule.waitUntil(WAIT_MS) {
        rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    }

    // text is the last thing the page loads.
    private fun shoot(name: String, t: String, text: String, open: () -> Unit = {}) {
        shot = "$name $t"
        theme = t
        rule.waitForIdle()
        waitFor(text)
        open()
        rule.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/${name}_$t.png")
    }

    private fun shootAll(name: String, text: String, open: () -> Unit = {}) {
        for (t in listOf("light", "dark")) shoot(name, t, text, open)
        scale = LARGE
        shoot("${name}_large", "dark", text, open)
        scale = 1f
    }

    @Test fun library() {
        show { Library() }
        shootAll("library", "3 claims to review")
        rule.onAllNodesWithText("Needs review")[0].assertIsDisplayed()
    }

    @Test fun libraryPage() {
        show {
            val store = fixture.hub.codex
            val review = ReviewOps(store, { _, _ -> })
            WikiPageView(ROLLOUT, ROLLOUT.pages[1], null, now, actions(), review, {}, {}, {}, onAsk = {})
        }
        shootAll("library_page", "Training is on 8 January")
        rule.onNodeWithText("Propose claim").assertIsDisplayed()
    }

    @Test fun search() {
        val words = SearchWords(mutableStateOf(""), mutableStateOf("all"))
        var profile by mutableStateOf("all")
        var filtering by mutableStateOf(false)
        val filter = { SearchShow(profile) { profile = it } }
        val recent = SearchRecent(listOf("rollout due:week", "badges", "@grace"), listOf("wiki:work:rollout"))
        show {
            Column {
                PageHeader("Search", onMenu = {})
                SearchPage(
                    SEARCHED,
                    filter(),
                    words,
                    SearchMemory(recent) {},
                    SearchLinks({}, {}, {})
                ) { _, _ -> emptyList() }
            }
            if (filtering) SearchFilterSheet(filter(), words) { filtering = false }
        }
        for (t in listOf("light", "dark")) shoot("search_blank", t, "Recent searches")
        words.ask("shops")
        shootAll("search_hits", "Lunch with the shops team")
        words.ask("shops due:overdue")
        profile = WORK
        for (t in listOf("light", "dark")) shoot("search_filtered", t, "Overdue")
        filtering = true
        for (t in listOf("light", "dark")) shoot("search_filter_sheet", t, "Unassigned")
        filtering = false
        profile = "all"
        words.ask("nothing like it")
        shoot("search_none", "dark", "No matches")
    }

    @Test fun routines() {
        show { Routines() }
        shootAll("routines", "Drafts only")
        rule.onNodeWithText("Every half hour, 08 to 17").assertIsDisplayed()
        rule.onNodeWithText("Show 2 off or finished").assertIsDisplayed()
    }

    @Test fun newRoutine() {
        show { NewRoutineSheet(fixture.hub, actions(), WORK, form) {} }
        for (t in listOf("light", "dark")) shoot("routine_new", t, "Instructions")
        form = RoutineForm().told("Check the badge orders. Tell me which ones are late and add a task for each.")
        for (t in listOf("light", "dark")) shoot("routine_filled", t, "Name")
    }

    // The sheet is a window of its own, which takes its text size from Android.
    @Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi", fontScale = LARGE)
    @Test
    fun newRoutineLarge() {
        form = RoutineForm().told("Check the badge orders. Tell me which ones are late and add a task for each.")
        show { NewRoutineSheet(fixture.hub, actions(), WORK, form) {} }
        shoot("routine_filled_large", "dark", "Name")
    }

    @Test fun memory() {
        memories().forEach { fixture.hub.codex.add(it) }
        show { MemoryScreen(fixture.hub, {}) }
        shootAll("memory", "Projects")
        rule.onNodeWithText("Show 1 retired").assertIsDisplayed()
        shootAll("go_claim", "Projects") { rule.onNodeWithText("2 memories to approve").performClick() }
        rule.onNodeWithText("Run the login tests before every commit").assertIsDisplayed()
        rule.onNodeWithText("Approve").assertIsDisplayed()
    }

    private fun actions() = TaskActions(fixture.hub.codex, { _, _ -> })

    @Composable
    private fun Header(title: String, more: Boolean = false) = PageHeader(title, onMenu = {}) {
        IconBtn("add", "Add", {})
        if (more) IconBtn("kebab-vertical", "More", {})
    }

    @Composable
    private fun Library() = Column {
        Header("Library", more = true)
        val nav = LibraryNav({}, {}, {}, null)
        WikiIndexPage(LIBRARY, null, now, actions(), false, nav, LibrarySheets(null) {})
    }

    @Composable
    private fun Routines() = Column {
        Header("Routines")
        RoutinesPage(fixture.hub, ROUTINES, null, now, actions(), RoutineNav({}, {}, {}))
    }
}
