package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.BuildAsk
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.Pending
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// How far each task of a feature is, its Pause, and which questions stand on its page.
class FeatureLogicTest {
    private fun JsonArray.word(i: Int) = this[i].jsonPrimitive.contentOrNull
    private fun JsonObject.word(key: String) = getValue(key).jsonPrimitive.contentOrNull
    private fun JsonObject.rows(key: String) = getValue(key).jsonArray.map { it.jsonArray }

    @Test fun theRowsAndPauseOfAFeature() {
        val marks = mapOf(
            "done" to Mark.Done,
            "working" to Mark.Working,
            "waiting" to Mark.Waiting,
            "needs" to Mark.NeedsYou
        )
        val cases = Json.parseToJsonElement(File("../../shared/fixtures/build-feature.json").readText()).jsonArray
        for (case in cases.map { it.jsonObject }) {
            val tasks = case.rows("tasks").map {
                val n = it[0].jsonPrimitive.int
                BuildTask(n, "Task $n", it.word(1)!!)
            }
            val steps = case.rows("steps").map {
                val n = it[0].jsonPrimitive.int
                BuildStep(n, it.word(1)!!, it.word(3), "Step $n", it.word(2)!!)
            }
            val part = BuildPart("a", "A", state = case.word("feature")!!, tasks = tasks.map { it.n })
            val state = case.word("state")!!
            val build = EngineBuild("b", state = state, parts = listOf(part), tasks = tasks, steps = steps)
            val asks = case.getValue("asks").jsonArray.map { it.jsonPrimitive.int }.toSet()
            val rows = case.rows("rows").map { Triple(it.word(0), marks[it.word(1)], it.word(2)) }
            assertEquals(case.word("name"), rows, workRows(build, part, asks).map { Triple(it.name, it.mark, it.word) })
            assertEquals(case.word("name"), case.word("hold"), holdOf(build, part, asks.isNotEmpty())?.label)
        }
    }

    private val asking = EngineBuild(
        "b",
        parts = listOf(BuildPart("a", "A", tasks = listOf(1)), BuildPart("c", "C", tasks = listOf(2))),
        tasks = listOf(BuildTask(1, "One"), BuildTask(2, "Two")),
        steps = listOf(BuildStep(1001, "check", "a", "The check")),
        questions = listOf(
            BuildAsk("check", line = "bun test"),
            BuildAsk("request", 1, request = "p", needs = BuildNeeds("Can it run this command?")),
            BuildAsk("task", 2),
            BuildAsk("step", 1001)
        )
    )

    // A request the chat has an answer to has no card any more, and one that needs the chat's own card has none.
    @Test fun aRequestHasACardWhileTheChatWaitsForIt() {
        fun titles(vararg pending: Pending) = carded(asking, pending.toList()).map { it.title }
        val one = Ask("Which?", "", false, emptyList())
        val rest = listOf("The check command", "Two", "The check")
        assertEquals(rest, titles())
        assertEquals(listOf("The check command", "One", "Two", "The check"), titles(Pending.Question("p", listOf(one))))
        assertEquals(rest, titles(Pending.Question("p", listOf(one, one))))
        assertEquals(rest, titles(Pending.Question("p", listOf(one.copy(multiSelect = true)))))
    }

    @Test fun aFeatureShowsOnlyItsOwnQuestions() {
        val all = questions(asking)
        assertEquals(listOf(1, 1001), asksOf(asking, asking.parts[0], all).map { it.n })
        val alone = asking.copy(parts = asking.parts.take(1))
        assertEquals(all, asksOf(alone, alone.parts[0], all))
    }
}
