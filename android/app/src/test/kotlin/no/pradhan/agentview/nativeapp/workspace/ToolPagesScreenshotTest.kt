package no.pradhan.agentview.nativeapp.workspace

import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.ops.McpScreen
import no.pradhan.agentview.nativeapp.ops.PullsScreen
import no.pradhan.agentview.nativeapp.ops.UsageScreen
import no.pradhan.agentview.nativeapp.travel.PlanItem
import no.pradhan.agentview.nativeapp.travel.PlanItemSheet
import no.pradhan.agentview.nativeapp.travel.TravelScreen
import no.pradhan.agentview.nativeapp.travel.Trip
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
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
import java.time.Instant

private const val WAIT_MS = 10_000L
private const val LARGE = 1.3f
private const val HOURS = 3_600_000L

// Rows say how long ago, so the times are hours before now and read the same on every run.
private fun ago(hours: Int) = System.currentTimeMillis() - hours * HOURS - HOURS / 2
private fun iso(hours: Int) = Instant.ofEpochMilli(ago(hours)).toString()

private const val STATUS = """{"branch":"badge-rollout","ahead":2,"files":[
    {"path":"src/orders/BadgeOrder.kt","status":"M","staged":true},
    {"path":"src/orders/BadgeOrderList.kt","status":"A","staged":true},
    {"path":"src/orders/OldOrders.kt","status":"D"},
    {"path":"src/training/TrainingPlan.kt","status":"M"},
    {"path":"docs/rollout.md","status":"M"},
    {"path":"src/shops/ShopOpeningHoursAndHolidays.kt","status":"?"},
    {"path":"README.md","status":"M"}],
    "hashes":{"w:docs/rollout.md":"a1","w:README.md":"b2","s:src/orders/BadgeOrder.kt":"c3"}}"""

private fun branch() = """{"base":"main","diff":"diff --git a/README.md b/README.md\n@@ -1 +1 @@\n-a\n+b\n","files":[
    {"path":"src/orders/BadgeOrder.kt","additions":12,"deletions":3},
    {"path":"src/orders/BadgeOrderList.kt","additions":140},
    {"path":"src/orders/OldOrders.kt","deletions":88},
    {"path":"src/training/TrainingPlan.kt","additions":7,"deletions":7},
    {"path":"docs/rollout.md","additions":4,"deletions":1},
    {"path":"src/shops/ShopOpeningHoursAndHolidays.kt","additions":61},
    {"path":"README.md","additions":1,"deletions":1}],
    "commits":[{"hash":"a1b2c3d","subject":"Order badges for the first twelve shops","at":${ago(2)}},
    {"hash":"b2c3d4e","subject":"Show the training plan per shop","at":${ago(5)}}]}"""

private fun findings() = """{"repo":"/repo","target":"local","at":${ago(3)},"findings":[
    {"file":"src/orders/BadgeOrder.kt","line":42,"summary":"An order without a shop is sent twice",
    "failure":"A retry after a timeout sends the order again","verdict":"CONFIRMED"},
    {"file":"src/training/TrainingPlan.kt","line":7,"summary":"The plan is sorted by name, not by date"}]}"""

private fun pulls() = """[
    {"number":6,"title":"Order badges for the first twelve shops","author":"you","branch":"badge-rollout","mine":true,
    "checks":"failure","updatedAt":"${iso(2)}","url":"https://example.com/6"},
    {"number":5,"title":"Show the training plan per shop","author":"you","mine":true,"review":"APPROVED",
    "checks":"success","updatedAt":"${iso(5)}"},
    {"number":9,"title":"Move the opening hours to the shop page","author":"grace","reviewRequested":true,
    "branch":"opening-hours","checks":"success","updatedAt":"${iso(3)}","url":"https://example.com/9"},
    {"number":4,"title":"Print labels in two sizes","author":"alan","draft":true,"updatedAt":"${iso(7)}"},
    {"number":3,"title":"Update the libraries","author":"dependabot","updatedAt":"${iso(9)}"}]"""

private fun pull() = """{"body":"The opening hours were on two pages. Now they are only on the **shop page**.",
    "checks":[{"name":"lint","state":"success","url":"https://example.com/l"},
    {"name":"unit tests","state":"failure","url":"https://example.com/u"},
    {"name":"build","state":"pending","url":"https://example.com/b"},
    {"name":"docs","state":"success","url":"https://example.com/d"}],
    "reviews":[{"author":"ada","state":"CHANGES_REQUESTED","body":"Holidays are missing.","at":"${iso(4)}"}],
    "commits":[{"oid":"1","message":"Move the hours"},{"oid":"2","message":"Drop the old page"}],
    "files":[{"path":"src/shops/ShopPage.kt","additions":48,"deletions":6},
    {"path":"src/shops/OpeningHours.kt","additions":3,"deletions":70}],"diff":""}"""

// One trip that goes on for many years, so its state and the next item do not change with the day of the run.
private const val TRAVEL = """{"home":"1 Example Street","trips":[
    {"id":"t1","name":"Stockholm offsite","from":"2020-03-02","to":"2099-03-05","notes":"Hotel code ABC123",
    "plan":[
    {"id":"p1","day":"2099-03-02","start":"09:30","end":"10:35","kind":"flight","title":"OSL to ARN","ref":"SK 484"},
    {"id":"p2","day":"2099-03-02","kind":"hotel","title":"Harbour Hotel","place":"Old Town"},
    {"id":"p3","day":"2099-03-03","start":"09:00","kind":"event","title":"Workshop with the shop team"},
    {"id":"p4","day":"2099-03-03","start":"18:30","kind":"meal","title":"Dinner","place":"By the harbour"}],
    "checklist":[{"id":"c1","text":"Print the boarding pass"},{"id":"c2","text":"Pack the badges","done":true}]},
    {"id":"t2","name":"Bergen training"},
    {"id":"t3","name":"Trondheim visit","from":"2020-01-10","to":"2020-01-11"}],
    "receipts":[{"id":"r1","tripId":"t1","name":"taxi.pdf","merchant":"City Taxi","amount":420,"currency":"NOK",
    "date":"2020-03-02","category":"Taxi","mime":"application/pdf"}]}"""

private const val USAGE = """{"accounts":[
    {"account":"work","name":"Work","latest":{"fiveHour":{"pct":38},"week":{"pct":71},
    "models":[{"name":"Opus","pct":22}],"extra":{"enabled":false}},
    "days":[{"day":"2026-12-01","input":1200000,"output":300000,"cacheRead":9000000}]},
    {"account":"main","name":"Personal"}]}"""

private const val FOLDER = """[{"name":"docs","dir":true},{"name":"src","dir":true},{"name":"build.gradle.kts"},
    {"name":"README.md"},{"name":"settings.gradle.kts"}]"""

private const val SERVERS = """[
    {"name":"calendar","status":"needs-auth","scope":"user","type":"http","command":"https://example.com/mcp"},
    {"name":"orders","status":"failed","scope":"project","error":"spawn orders-mcp ENOENT at line 1"},
    {"name":"files","status":"connected","scope":"user","tools":[{"name":"read_file","description":"Reads a file"}]},
    {"name":"search","status":"connected","scope":"project"},
    {"name":"labels","status":"disabled","scope":"user"}]"""

private fun sketches() = """[{"name":"phone-orders.html","path":"/a/phone-orders.html","mtime":${ago(3)}},
    {"name":"badge-label.html","path":"/a/badge-label.html","mtime":${ago(6)}}]"""

// The tool pages with data: Source control and a diff, Pull requests and one of them, Travel and its form, Usage,
// Files, MCP servers and Sketches.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class ToolPagesScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var fixture: ChatFixture
    private var theme by mutableStateOf("light")
    private var scale by mutableFloatStateOf(1f)

    // A new page for each picture, so none starts where the one before was.
    private var shot by mutableStateOf("")

    @Before fun open() {
        val app = RuntimeEnvironment.getApplication()
        Settings.Global.putFloat(app.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        val answers = mapOf(
            "/api/git/status" to STATUS,
            "/api/git/branch" to branch(),
            "/api/findings" to findings(),
            "/api/gh/prs" to pulls(),
            "/api/gh/pr/9" to pull(),
            "/api/travel" to TRAVEL,
            "/api/usage" to USAGE,
            "/api/dir" to FOLDER,
            "/api/mcp/probe" to SERVERS,
            "/api/mcp/connectors" to "[]",
            "/api/mcp/groups" to "{}",
            "/api/sketches" to sketches()
        )
        fixture = ChatFixture(answers, readOnly = false)
        fixture.show(emptyList())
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

    private fun shootAll(name: String, text: String, large: Boolean = true, open: () -> Unit = {}) {
        for (t in listOf("light", "dark")) shoot(name, t, text, open)
        if (!large) return
        scale = LARGE
        shoot("${name}_large", "dark", text, open)
        scale = 1f
    }

    @Test fun sourceControl() {
        show { ChangesScreen(fixture.hub) {} }
        shootAll("source_control", "+12")
        shootAll("source_diff", "+12", large = false) {
            rule.onAllNodesWithText("BadgeOrder.kt")[0].performClick()
            waitFor("Hello, ")
        }
        rule.onNodeWithText("1 of 7").assertIsDisplayed()
        rule.onNodeWithText("Discard").performClick()
        rule.onNodeWithText("Discard the changes in BadgeOrder.kt?").assertIsDisplayed()
    }

    @Test fun pullRequests() {
        show { PullsScreen(fixture.hub, {}) }
        shootAll("pulls", "dependabot")
        shootAll("pull", "dependabot", large = false) {
            rule.onNodeWithText("Move the opening hours to the shop page").performClick()
            waitFor("The opening hours were on")
            waitFor("Fix all 2")
        }
        rule.onNodeWithText("Approve").assertIsDisplayed()
    }

    @Test fun travel() {
        show { TravelScreen(fixture.hub) {} }
        shootAll("trip", "Checklist")
        shootAll("travel", "Checklist", large = false) {
            rule.onNodeWithContentDescription("Back").performClick()
            waitFor("Show 1 past trip")
        }
    }

    @Test fun travelForm() {
        show { ItemForm() }
        for (t in listOf("light", "dark")) shoot("travel_form", t, "Booking")
    }

    // The form is a window of its own, which takes its text size from Android.
    @Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi", fontScale = LARGE)
    @Test
    fun travelFormLarge() {
        show { ItemForm() }
        shoot("travel_form_large", "dark", "Booking")
    }

    @Composable
    private fun ItemForm() {
        val item = PlanItem("p1", "2099-03-02", "09:30", "", "flight", "OSL to ARN", ref = "SK 484")
        PlanItemSheet(fixture.hub, Trip("t1", "Stockholm offsite", plan = listOf(item)), item, "2099-01-01", {}, {})
    }

    @Test fun usage() {
        show { UsageScreen(fixture.hub) {} }
        shootAll("usage", "Tokens per day", large = false)
    }

    @Test fun files() {
        show { FilesScreen(fixture.hub) {} }
        shootAll("files", "README.md", large = false)
    }

    @Test fun mcpServers() {
        show { McpScreen(fixture.hub) {} }
        shootAll("mcp", "labels")
    }

    @Test fun sketchList() {
        show { SketchesScreen(fixture.hub) {} }
        shootAll("sketches", "badge-label", large = false)
    }
}
