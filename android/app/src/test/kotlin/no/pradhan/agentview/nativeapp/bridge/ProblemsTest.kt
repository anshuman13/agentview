package no.pradhan.agentview.nativeapp.bridge

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.float
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// The cases the Mac runs too.
class ProblemsTest {
    private val all = Json.parseToJsonElement(File("../../shared/fixtures/layout-problems.json").readText()).jsonObject
    private val window = numbers(all.getValue("window")).let { (width, height) -> Rect(0f, 0f, width, height) }

    private fun numbers(value: JsonElement) = value.jsonArray.map { it.jsonPrimitive.float }

    private fun box(value: JsonElement) =
        numbers(value).let { Rect(Offset(it[0], it[1]), Size(it[2], it[3])) }

    private fun texts(value: JsonElement?) = value?.jsonArray.orEmpty().map { it.jsonPrimitive.content }

    private fun shown(value: JsonObject) = Shown(
        value.getValue("text").jsonPrimitive.content,
        box(value.getValue("box")),
        value["clip"]?.let(::box) ?: window,
        texts(value["scrolls"]).map { name -> Side.entries.first { it.name.lowercase() == name } }.toSet(),
        control = value["control"]?.jsonPrimitive?.content == "true",
        shortened = value["shortened"]?.jsonPrimitive?.content == "true"
    )

    @Test fun findsTheSharedListOfLayoutProblems() {
        for (case in all.getValue("cases").jsonArray.map { it.jsonObject }) {
            val shown = case.getValue("shown").jsonArray.map { shown(it.jsonObject) }
            assertEquals("${case["name"]}", texts(case["expected"]), problems(window, shown))
        }
    }
}
