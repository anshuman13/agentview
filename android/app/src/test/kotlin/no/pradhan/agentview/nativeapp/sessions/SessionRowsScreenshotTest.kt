package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import com.github.takahirom.roborazzi.captureScreenRoboImage
import no.pradhan.agentview.nativeapp.codex.autopilot.RunBadge
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.ops.UsageAccount
import no.pradhan.agentview.nativeapp.ops.UsageLatest
import no.pradhan.agentview.nativeapp.ops.UsageLine
import no.pradhan.agentview.nativeapp.ops.UsageWindow
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.av
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// The folder row and the chat rows (state icon, title, age, builds folded); images in src/test/screenshots.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class SessionRowsScreenshotTest {
    @get:Rule val rule = createComposeRule()

    @Test fun rows() {
        var theme by mutableStateOf("light")
        val now = System.currentTimeMillis() - 7_200_000
        val g = RepoGroup("/repo", "agentview").apply {
            open += LiveChat("l", "Working chat", "/repo", running = true)
            recent += SavedSession("a", "Unread chat", "/repo", lastModified = now)
            recent += SavedSession("b", "Seen chat", "/repo", lastModified = now - 1_000)
            last = now
        }
        val seen = mapOf("a" to now - 1_000, "b" to now - 1_000)
        val actions =
            RowActions(pinned = false, canPin = true, onPin = {}, onRename = {}, onClose = null, onArchive = {})
        rule.setContent {
            AgentViewTheme(theme) {
                Column(Modifier.fillMaxSize().background(av.groupCard)) {
                    SectionHeader("Account usage", caps = true)
                    UsageLine(usage(), 0)
                    RepoRow(g, seen, emptyList()) {}
                    looks().forEach { ChatListRow(it, actions, {}, null, null) }
                }
            }
        }
        for (t in listOf("light", "dark")) {
            theme = t
            rule.waitForIdle()
            captureScreenRoboImage("src/test/screenshots/session_rows_$t.png")
        }
    }

    private val now = System.currentTimeMillis() - 7_200_000

    private fun look(title: String, shown: ChatState?, builds: List<SpawnedBuild> = emptyList(), run: LiveRun? = null) =
        ChatRowLook(
            title,
            now,
            shown,
            false,
            run,
            run?.let { RunBadge.Next },
            Fold(ChatBuilds(builds) {}, false) {}
        )

    private fun usage() = listOf(
        UsageAccount(
            "work",
            "Claude Work",
            UsageLatest(fiveHour = UsageWindow(42.0, 10_080_000), week = UsageWindow(59.0, 367_200_000))
        ),
        UsageAccount("codex", "Codex", UsageLatest(fiveHour = UsageWindow(96.0, 1_800_000)))
    )

    private fun looks() = listOf(
        look("Chat view review", ChatState.Running, run = LiveRun("r")),
        look("Streamline spec", null, listOf(SpawnedBuild(sessionId = "b", state = "running", done = 3, total = 18))),
        look("Waiting for a yes", ChatState.Needs),
        look("Stopped on an error", ChatState.Failed),
        look("Unread chat", ChatState.Done),
        look("Seen chat with a long title cut at the end", null),
    )
}
