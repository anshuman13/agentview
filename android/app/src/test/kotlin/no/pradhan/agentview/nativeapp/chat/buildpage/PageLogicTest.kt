package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.behaviours
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.planTasks
import no.pradhan.agentview.nativeapp.net.BuildAsk
import no.pradhan.agentview.nativeapp.net.BuildEnd
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.net.PlanScreen
import no.pradhan.agentview.nativeapp.net.PlanTask
import no.pradhan.agentview.nativeapp.net.SessionPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Which chats have the build page, and what is on it.
class PageLogicTest {
    private val old = ChatRun("r", kind = "build", chatId = "c", spec = "a.md", startedAt = 10)
    private val screen = PlanScreen("page", "The page")
    private val parts = listOf(
        PlanPart("list", "List", "Oldest first", listOf(screen), listOf(PlanTask(2), PlanTask(1)))
    )
    private val plan = BuildPlan("refunds", "Refunds", parts = parts, tasks = 2)
    private val build = EngineBuild(
        "b",
        "Refunds",
        "running",
        done = 1,
        total = 2,
        parts = listOf(BuildPart("list", "List", done = 1, tasks = listOf(1, 2))),
        tasks = listOf(BuildTask(1, "One", "done"), BuildTask(2, "Two", "building"))
    )
    private val asks = build.copy(
        needsYou = true,
        questions = listOf(BuildAsk("task", 2, needs = BuildNeeds("Which?")))
    )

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
        assertEquals(Opened(Body.Running), shown(plan, asks))
        assertEquals(Opened(Body.Running), shown(plan, build, pick = "b"))
        assertEquals(Opened(Body.Running), shown(started, build.copy(state = "done", result = BuildEnd())))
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

    @Test fun whatWasOpenedGoesOnceItIsNotThere() {
        val part = Opened(Body.Part, "list")
        for (o in listOf(Opened(Body.Task, "2"), Opened(Body.Picture, "page"))) {
            assertEquals(o, shown(plan, null, o))
            assertEquals(Opened(Body.Plan), shown(plan.copy(parts = emptyList()), null, o))
        }
        assertEquals(part, shown(null, asks, part, Opened(Body.Task, "9")))
        // Task 2 has no agent yet.
        assertEquals(part, shown(null, asks, part, Opened(Body.Agent, "2")))
    }

    @Test fun theHeaderSaysWhereYouAre() {
        fun head(plan: BuildPlan?, build: EngineBuild?, vararg opened: Opened) =
            pageTitle(plan, build, PagePlace(opened = opened.toList()))
        assertEquals("Refunds", head(plan, null, Opened(Body.Task, "1")))
        assertEquals("List", head(plan, null, Opened(Body.Picture, "page")))
        val wide = plan.copy(parts = parts + PlanPart("b", "B", tasks = listOf(PlanTask(3))))
        assertEquals("B", head(wide, null, Opened(Body.Part, "b")))
        assertEquals("B", head(wide, null, Opened(Body.Part, "b"), Opened(Body.Task, "3")))
        assertEquals("Refunds", head(null, build))
        val several = asks.copy(parts = build.parts + BuildPart("b", "B"))
        assertEquals("Refunds", head(null, several))
        assertEquals("List", head(null, several, Opened(Body.Part, "list"), Opened(Body.Task, "2")))
        assertEquals("Refunds", head(null, build, Opened(Body.Task, "2")))
        assertEquals("List", head(null, build, Opened(Body.Part, "list")))
    }

    @Serializable
    private data class Line(val label: String?, val text: String, val decision: String?)

    @Serializable
    private data class Behaves(val name: String, val plan: BuildPlan, val expected: List<Line>)

    // The desktop reads the same list.
    @Test fun everyDecisionStandsWithItsReason() {
        val cases = File("../../shared/fixtures/plan-behaves.json").readText()
        for (case in Json.decodeFromString<List<Behaves>>(cases)) {
            val lines = behaviours(case.plan).map { Line(it.label, it.text, it.decision?.what) }
            assertEquals(case.name, case.expected, lines)
        }
    }

    @Test fun tasksStandInTheOrderTheyAreBuilt() = assertEquals(listOf(1, 2), planTasks(plan).map { it.n })

    @Test fun aNewPictureOfTheSameNameIsReadAgain() {
        val first = Shot(ShotFrom.Build, "c", "b", "a.filled.light.png", 1.0, "A")
        assertFalse(first.key == first.copy(at = 2.0).key)
    }
}
