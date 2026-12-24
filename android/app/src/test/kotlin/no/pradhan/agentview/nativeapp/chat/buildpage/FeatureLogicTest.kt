package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.BuildAsk
import no.pradhan.agentview.nativeapp.net.BuildFix
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildStep
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.FoundWork
import no.pradhan.agentview.nativeapp.net.NotBuilt
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// How far each task of a feature is, its Pause, and which questions stand on its page.
class FeatureLogicTest {
    private fun JsonArray.word(i: Int) = this[i].jsonPrimitive.contentOrNull
    private fun JsonObject.word(key: String) = getValue(key).jsonPrimitive.contentOrNull
    private fun JsonObject.rows(key: String) = getValue(key).jsonArray.map { it.jsonArray }

    private val marks = mapOf(
        "done" to Mark.Done,
        "working" to Mark.Working,
        "waiting" to Mark.Waiting,
        "needs" to Mark.NeedsYou,
        "planning" to Mark.Planning,
        "out" to Mark.NotBuilt
    )

    private fun cases(file: String) =
        Json.parseToJsonElement(File("../../shared/fixtures/$file").readText()).jsonArray.map { it.jsonObject }

    private fun buildOf(case: JsonObject, parts: (List<BuildTask>) -> List<BuildPart>): EngineBuild {
        val tasks = case.rows("tasks").map {
            val n = it[0].jsonPrimitive.int
            val fix = it.getOrNull(2)?.let { fix -> protocolJson.decodeFromJsonElement<BuildFix?>(fix) }
            BuildTask(n, "Task $n", it.word(1)!!, fix = fix, notBuilt = missing(it.getOrNull(3)))
        }
        val steps = case.rows("steps").map {
            val n = it[0].jsonPrimitive.int
            BuildStep(n, it.word(1)!!, it.word(3), "Step $n", it.word(2)!!)
        }
        return EngineBuild("b", state = case.word("state")!!, parts = parts(tasks), tasks = tasks, steps = steps)
    }

    private fun missing(json: JsonElement?) = json?.let { protocolJson.decodeFromJsonElement<NotBuilt?>(it) }

    private fun asksIn(case: JsonObject) = case.getValue("asks").jsonArray.map { it.jsonPrimitive.int }.toSet()

    private fun rowsIn(case: JsonObject, key: String = "rows") =
        case.rows(key).map { Triple(it.word(0), marks[it.word(1)], it.word(2)) }

    @Test fun theRowsAndPauseOfAFeature() {
        for (case in cases("build-feature.json")) {
            val build = buildOf(case) { tasks ->
                val own = BuildPart("a", "A", state = case.word("feature")!!, tasks = tasks.map { it.n })
                listOf(own.copy(notBuilt = missing(case["notBuilt"])))
            }
            val part = build.parts[0]
            val asks = asksIn(case)
            val rows = workRows(build, part, asks)
            assertEquals(case.word("name"), rowsIn(case), rows.map { Triple(it.name, it.mark, it.word) })
            assertEquals(case.word("name"), rows, rows.map { workRow(build, it.n, asks) })
            assertEquals(case.word("name"), case.word("hold"), holdOf(build, part, asks.isNotEmpty())?.label)
        }
    }

    @Test fun theFeaturesOfABuild() {
        for (case in cases("build-features.json")) {
            val build = buildOf(case) {
                case.rows("features").map { f ->
                    val own = f[2].jsonArray.map { it.jsonPrimitive.int }
                    val more = f.getOrNull(3)?.jsonObject
                    val found = more?.get("found")?.let { protocolJson.decodeFromJsonElement<FoundWork>(it) }
                    val part = BuildPart(f.word(0)!!, f.word(0)!!, state = f.word(1)!!, tasks = own)
                    part.copy(found = found, notBuilt = missing(more?.get("notBuilt")))
                }
            }
            val rows = featureRows(build, asksIn(case)).map { Triple(it.name, it.mark, it.word) }
            assertEquals(case.word("name"), rowsIn(case), rows)
            if ("found" !in case) continue
            val found = foundRows(build, asksIn(case), case["planning"]?.jsonPrimitive?.content)
            assertEquals(case.word("name"), rowsIn(case, "found"), found.map { Triple(it.name, it.mark, it.word) })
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

    // What failed has the card of what was not built, which comes after the questions.
    @Test fun aTaskThatFailedAsksNothing() {
        val two = asking.tasks[1].copy(notBuilt = NotBuilt("It failed"))
        val failed = asking.copy(tasks = listOf(asking.tasks[0], two))
        assertEquals(listOf("The check command", "The check"), carded(failed, emptyList()).map { it.title })
    }

    @Test fun aFeatureShowsOnlyItsOwnQuestions() {
        val all = questions(asking)
        assertEquals(listOf(1, 1001), asksOf(asking, asking.parts[0], all).map { it.n })
        val alone = asking.copy(parts = asking.parts.take(1))
        assertEquals(all, asksOf(alone, alone.parts[0], all))
    }
}
