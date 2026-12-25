package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.ChatFixture
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.CantUndo
import no.pradhan.agentview.nativeapp.net.DangerPart
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.answerCmd
import no.pradhan.agentview.nativeapp.net.permissionCmd
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// The requests that wait in a chat show one at a time.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-hdpi")
class PendingScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fx = ChatFixture(readOnly = false)

    @After fun close() = fx.close()

    private fun command(n: Int) = Pending.Permission(
        "p$n",
        "Bash",
        "Can it run this command?",
        "",
        JsonObject(mapOf("command" to JsonPrimitive("bun run step$n"))),
        canAlwaysAllow = true,
        confirmFirst = false
    )

    private fun sent(n: Int) = fx.sent.count { "\"p$n\"" in it }

    @Test fun aDoubleClickAnswersOneOfSixRequests() {
        var pending by mutableStateOf((1..6).map(::command))
        rule.setContent { AgentViewTheme("light") { PendingList(pending, "default", fx.hub, "claude") } }
        rule.onAllNodesWithText("Allow").assertCountEquals(1)
        rule.onNodeWithText("5 more after this").assertExists()
        rule.mainClock.advanceTimeBy(GUARD_MS)

        rule.onNodeWithText("Allow").performClick()
        pending = pending.drop(1)
        rule.onNodeWithText("4 more after this").assertExists()
        rule.onNodeWithText("Allow").performClick()
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.waitUntil(WAIT_MS) { sent(1) == 1 }
        rule.onNodeWithText("Allow").performClick()
        rule.waitUntil(WAIT_MS) { sent(2) > 0 }
        assertTrue("${fx.sent}", sent(2) == 1 && fx.sent.size == 2)
    }

    @Test fun oneTapDeniesAndTheBoxCanAskWhy() {
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(command(1)), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Deny").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals(listOf(permissionCmd("p1", false)), fx.sent.toList())
        assertEquals(setOf(fx.hub.store.wanted), fx.hub.denied.value.keys)
    }

    private fun long(last: String) = command(1).copy(
        input = JsonObject(mapOf("command" to JsonPrimitive((1..80).joinToString("\n") { "echo $it" } + "\n$last")))
    )

    @Test fun aCommandThatDeletesIsAllowedAfterItsEnd() {
        val p = long("rm -r old").let {
            val at = it.input.getValue("command").jsonPrimitive.content.indexOf("rm -r old")
            it.copy(cantUndo = CantUndo(listOf(DangerPart(at, "rm -r old")), "This deletes files."))
        }
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(p), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Deny").assertIsDisplayed()
        rule.onNodeWithText("Allow").assertIsDisplayed().assertIsNotEnabled()
        rule.onNodeWithText("Read to the end").performClick()
        rule.onNodeWithText("Allow").assertIsNotEnabled()
        rule.onNodeWithText("This deletes files.").performScrollTo()
        rule.onNodeWithText("Allow").assertIsDisplayed().performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals(listOf(permissionCmd("p1", true, read = true)), fx.sent.toList())
    }

    @Test fun oneTapAllowsAFoldedCommandThatCanBeUndone() {
        rule.setContent {
            AgentViewTheme("light") { PendingList(listOf(long("echo done")), "default", fx.hub, "claude") }
        }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Show all").performClick()
        rule.onNodeWithText("Deny").assertIsDisplayed()
        rule.onNodeWithText("Allow").assertIsDisplayed().performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals(listOf(permissionCmd("p1", true)), fx.sent.toList())
    }

    private fun write(text: String?) = Pending.Permission(
        "p1",
        "Write",
        "Can it change this file?",
        "",
        buildJsonObject {
            put("file_path", "/shop/list.txt")
            text?.let { put("content", it) }
        },
        canAlwaysAllow = false,
        confirmFirst = false
    )

    private fun waitFor(text: String) =
        rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    @Test fun aChangeOfAThousandLinesIsReadToItsLastLineBeforeAllow() {
        val p = write((1..1000).joinToString("\n") { "line $it" })
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(p), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onAllNodesWithText("Allow").assertCountEquals(0)
        rule.onNodeWithText("Read the change").performClick()
        waitFor("line 1")
        rule.onAllNodesWithText("Allow").assertCountEquals(0)
        // Going back leaves it open.
        rule.onNodeWithContentDescription("Back").performClick()
        rule.onNodeWithText("Read the change").performClick()
        waitFor("Go to the end")
        rule.onNodeWithText("Go to the end").performClick()
        waitFor("Allow")
        rule.onNodeWithText("line 1000").assertIsDisplayed()
        assertTrue(fx.sent.isEmpty())
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Allow").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        assertEquals(listOf(permissionCmd("p1", true)), fx.sent.toList())
    }

    @Test fun aChangeThatCantBeReadHasRetryAndNoAllow() {
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(write(null)), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Read the change").performClick()
        waitFor("Retry")
        rule.onAllNodesWithText("Allow").assertCountEquals(0)
        rule.onAllNodesWithText("Deny").assertCountEquals(2)
    }

    // Another Hub reads the comments the first one left on the phone.
    @Test fun commentsOnAPlanThatWereNotSentAreKept() {
        val plan = (1..60).joinToString("\n\n") { "$it. Step $it" }
        val input = JsonObject(mapOf("plan" to JsonPrimitive(plan)))
        val p = Pending.Permission("p4", "ExitPlanMode", "Start with this plan?", "", input, false, false)
        var hub by mutableStateOf<Hub?>(fx.hub)
        rule.setContent {
            AgentViewTheme("light") { hub?.let { key(it) { PendingList(listOf(p), "plan", it, "claude") } } }
        }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onAllNodesWithText("Start").assertCountEquals(0)
        rule.onNodeWithText("Read the plan").performClick()
        rule.onNodeWithText("Comment").performClick()
        rule.onNode(hasSetTextAction()).performTextInput("Only on the site")
        rule.onNodeWithText("Add comment").performClick()
        rule.onNodeWithText("Send and keep planning").assertExists()
        hub = null
        rule.waitForIdle()
        val restarted = ChatFixture(readOnly = false)
        hub = restarted.hub
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(GUARD_MS)

        rule.onNodeWithText("Read the plan").performClick()
        rule.onNodeWithText("Only on the site").assertExists()
        rule.onNodeWithText("Send and keep planning").performClick()
        rule.waitUntil(WAIT_MS) { restarted.sent.isNotEmpty() }
        val note = "Comments on the plan:\n\n> 1. Step 1\nOnly on the site"
        assertEquals(listOf(permissionCmd("p4", false, note = note)), restarted.sent.toList())
        restarted.close()
    }

    // Few paragraphs that are long: before their text is there, all of them fit on the screen.
    @Test fun aPlanOfTwelveLongStepsIsReadToItsEndBeforeStart() {
        val plan = (1..12).joinToString("\n\n") { "Part $it. Prices" + "\n- Look at a price".repeat(8) }
        val input = JsonObject(mapOf("plan" to JsonPrimitive(plan)))
        val p = Pending.Permission("p7", "ExitPlanMode", "Start with this plan?", "", input, false, false)
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(p), "plan", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Read the plan").performClick()
        rule.waitUntil(WAIT_MS) {
            rule.onAllNodesWithText("Part 1. ", substring = true).fetchSemanticsNodes().isNotEmpty()
        }
        rule.onAllNodesWithText("Start").assertCountEquals(0)
        rule.onNodeWithText("Go to the end").performClick()
        waitFor("Start")
        rule.onNodeWithText("Part 12. ", substring = true).assertIsDisplayed()
    }

    @Test fun aPlanStartsTheWayThatIsChosen() {
        val input = JsonObject(mapOf("plan" to JsonPrimitive("Add gift cards")))
        val p = Pending.Permission("p5", "ExitPlanMode", "Start with this plan?", "", input, false, false)
        var shown by mutableStateOf(p.copy(changes = false))
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(shown), "plan", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Ask me").assertIsSelected()
        rule.onNodeWithText("Allow changes").performClick()
        rule.onNodeWithText("Start").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.size == 1 }

        shown = p.copy(id = "p6", changes = true)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("Allow changes").assertIsSelected()
        rule.onNodeWithText("Start").performClick()
        rule.waitUntil(WAIT_MS) { fx.sent.size == 2 }
        assertEquals(
            listOf(permissionCmd("p5", true, changes = true), permissionCmd("p6", true, changes = true)),
            fx.sent.toList()
        )
    }

    // The answers go out as the picked labels in their order and the typed words, all with the last question.
    @Test fun aCircleABoxAndSomethingElseAreAnsweredTogether() {
        val eight = (1..8).map { AskOption("Choice $it", preview = if (it == 1) "an example" else null) }
        val asks = listOf(Ask("Several?", "", true, eight), Ask("One?", "", false, eight))
        val q = Pending.Question("q1", asks)
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(q), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        fun tap(text: String) = rule.onNodeWithText(text, substring = true).performScrollTo().performClick()

        rule.onNodeWithText("Next").assertIsNotEnabled()
        rule.onAllNodesWithText("Something else").assertCountEquals(0)
        tap("Choice 3")
        tap("Choice 2")
        tap("Next")
        tap("Choice 8")
        tap("Something else")
        rule.onNodeWithText("Send").assertIsNotEnabled()
        rule.onNode(hasSetTextAction()).performTextInput(" by post ")
        tap("Back")
        rule.onNodeWithText("Choice 2").assertIsOn()
        tap("Next")
        assertTrue(fx.sent.isEmpty())
        tap("Send")
        rule.waitUntil(WAIT_MS) { fx.sent.isNotEmpty() }
        val answers = mapOf("Several?" to "Choice 2, Choice 3", "One?" to "by post")
        assertEquals(listOf(answerCmd("q1", answers)), fx.sent.toList())
    }

    private fun two(id: String) = listOf("A", "B").map(::AskOption).let {
        Pending.Question(id, listOf(Ask("One?", "", false, it), Ask("Two?", "", false, it)))
    }

    // Another Hub reads what the first one left on the phone, as after a restart.
    @Test fun theSecondQuestionIsAnsweredAfterTheAppWasClosed() {
        var hub by mutableStateOf<Hub?>(fx.hub)
        rule.setContent {
            AgentViewTheme("light") { hub?.let { key(it) { PendingList(listOf(two("q2")), "default", it, "claude") } } }
        }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("B").performClick()
        rule.onNodeWithText("Next").performClick()
        rule.onNodeWithText("Two?").assertExists()
        hub = null
        rule.waitForIdle()
        val restarted = ChatFixture(readOnly = false)
        hub = restarted.hub
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(GUARD_MS)

        rule.onNodeWithText("Two?").assertExists()
        rule.onNodeWithText("Back").performClick()
        rule.onNodeWithText("B").assertIsSelected()
        rule.onNodeWithText("Next").performClick()
        rule.onNodeWithText("A").performClick()
        rule.onNodeWithText("Send").performClick()
        rule.waitUntil(WAIT_MS) { restarted.sent.isNotEmpty() }
        assertEquals(listOf(answerCmd("q2", mapOf("One?" to "B", "Two?" to "A"))), restarted.sent.toList())
        restarted.close()
    }

    @Test fun anAnswerThatIsNotSentStaysWithRetry() {
        rule.setContent { AgentViewTheme("light") { PendingList(listOf(two("q3")), "default", fx.hub, "claude") } }
        rule.mainClock.advanceTimeBy(GUARD_MS)
        rule.onNodeWithText("B").performClick()
        rule.onNodeWithText("Next").performClick()
        rule.onNodeWithText("A").performClick()
        fx.cutOff()
        rule.onNodeWithText("Send").performClick()
        rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText("Retry").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Your answer is kept, but not sent. There is no connection.").assertExists()
        rule.onNodeWithText("A").assertIsSelected()
    }

    private companion object {
        const val GUARD_MS = 600L
        const val WAIT_MS = 5_000L
    }
}
