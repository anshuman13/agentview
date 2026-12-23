package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.net.SessionPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Which chats have the build page, and what is on it.
class PageLogicTest {
    private val old = ChatRun("r", kind = "build", chatId = "c", spec = "a.md", startedAt = 10)
    private val plan = BuildPlan("refunds", "Refunds", parts = listOf(PlanPart("list", "List")), tasks = 2)
    private val build = EngineBuild(
        "b",
        "Refunds",
        "running",
        done = 1,
        total = 2,
        parts = listOf(BuildPart("list", "List", 1, listOf(1, 2))),
        tasks = listOf(BuildTask(1, "One", "done"), BuildTask(2, "Two", "building"))
    )
    private val asks = build.copy(
        needsYou = true,
        tasks = listOf(BuildTask(1, "One", "done"), BuildTask(2, "Two", "blocked", needs = BuildNeeds("Which?")))
    )
    private val two = listOf(BuildScreen("a", "A", accepted = true), BuildScreen("b", "B", waits = true))

    private fun shown(plan: BuildPlan?, build: EngineBuild?, vararg opened: Opened, pick: String = "") =
        shownOn(plan, build, PagePlace(pick, opened.toList()))

    @Test fun aPlanOrAnEngineBuildHasThePage() {
        assertFalse(hasBuildPage(null, null))
        assertTrue(hasBuildPage(SessionPlan("a", 5.0), null))
        assertTrue(hasBuildPage(null, old.copy(engine = true)))
    }

    @Test fun aBuildOfTheOldLoopKeepsItsViewsUntilANewerPlan() {
        val ended = old.copy(state = "done", endedAt = 20)
        assertFalse(hasBuildPage(null, old))
        assertFalse(hasBuildPage(SessionPlan("a", 30.0), old))
        assertFalse(hasBuildPage(SessionPlan("a", 15.0), ended))
        assertTrue(hasBuildPage(SessionPlan("a", 30.0), ended))
    }

    @Test fun whatNeedsYouIsShownFirst() {
        val started = plan.copy(started = true)
        assertEquals(Opened(Body.Plan), shown(plan, null))
        assertEquals(Opened(Body.Running), shown(started, build))
        assertEquals(Opened(Body.Plan), shown(plan, build))
        assertEquals(Opened(Body.Question, "2"), shown(plan, asks))
        assertEquals(Opened(Body.Running), shown(plan, build, pick = "b"))
        assertEquals(Opened(Body.Accept), shown(started, build.copy(state = "done", screens = two)))
    }

    // The desktop reads the same list. It has the question, the screens and the result on the build's one page.
    @Test fun aPlanOrTheBuildIsFirstAsOnTheDesktop() {
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/build-first.json").readText()).jsonArray
        for (case in cases.map { it.jsonObject }) {
            fun word(key: String) = case.getValue(key).jsonPrimitive.contentOrNull
            val plan = word("plan")?.let { plan.copy(started = it == "started") }
            val build = (case.getValue("build") as? JsonObject)?.let { b ->
                val from = if (b.getValue("needsYou").jsonPrimitive.boolean) asks else build
                from.copy(state = b.getValue("state").jsonPrimitive.content)
            }
            val pick = when (word("pick")) {
                "plan" -> PICK_PLAN
                "build" -> "b"
                else -> ""
            }
            val first = if (shown(plan, build, pick = pick)?.body == Body.Plan) "plan" else "build"
            assertEquals(word("name"), word("expected"), first)
        }
    }

    // A step takes no words of yours: any answer only runs it again.
    @Test fun onlyAStepOfTheFinalCheckCanBeSkipped() {
        val check = BuildStep(1001, "check", state = "blocked", needs = BuildNeeds("Clear that up"))
        assertEquals(listOf(false, true), questions(asks.copy(steps = listOf(check))).map { it.step })
    }

    @Test fun whatWasOpenedGoesOnceItIsNotThere() {
        val part = Opened(Body.Part, "list")
        val question = Opened(Body.Question, "2")
        assertEquals(part, shown(plan, null, part))
        assertEquals(Opened(Body.Plan), shown(plan.copy(parts = emptyList()), null, part))
        assertEquals(question, shown(null, asks, part, question))
        assertEquals(part, shown(null, build, part, question))
    }

    @Test fun theHeaderSaysWhereYouAre() {
        fun head(plan: BuildPlan?, build: EngineBuild?, vararg opened: Opened) =
            pageHead(plan, build, PagePlace(opened = opened.toList()), "48m")!!.let { h ->
                (listOfNotNull(h.title, h.status?.text) + h.rest).joinToString(" | ")
            }
        assertEquals("Refunds | Plan | 1 part, 2 tasks", head(plan, null))
        assertEquals("List | Part | 1 of 1", head(plan, null, Opened(Body.Part, "list")))
        assertEquals("Refunds | Running | 1 of 2 | 48m", head(null, build))
        assertEquals("Refunds | Needs you | 1 of 2 | 48m", head(null, asks))
        assertEquals("List | 1 of 2 tasks done", head(null, build, Opened(Body.Part, "list")))
        assertEquals("B | Screen 2 of 2", head(null, build.copy(state = "done", screens = two)))
    }

    @Test fun aNewPictureOfTheSameNameIsReadAgain() {
        val first = Shot(ShotFrom.Build, "c", "b", "a.filled.light.png", 1.0, "A")
        assertFalse(first.key == first.copy(at = 2.0).key)
    }
}
