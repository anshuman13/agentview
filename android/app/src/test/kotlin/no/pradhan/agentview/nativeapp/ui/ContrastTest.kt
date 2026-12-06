package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.graphics.Color
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.pow

class ContrastTest {
    private fun lum(c: Color): Double {
        fun ch(v: Float) = v.toDouble().let { if (it <= 0.03928) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * ch(c.red) + 0.7152 * ch(c.green) + 0.0722 * ch(c.blue)
    }

    private fun ratio(a: Color, b: Color): Double {
        val (hi, lo) = listOf(lum(a), lum(b)).sortedDescending()
        return (hi + 0.05) / (lo + 0.05)
    }

    private fun check(name: String, min: Double, pairs: List<Pair<Color, Color>>) =
        pairs.forEachIndexed { i, (a, b) -> assertTrue("$name pair $i is ${ratio(a, b)}", ratio(a, b) >= min) }

    @Test fun rolesMeetContrast() {
        for ((name, c) in listOf("dark" to DarkColors, "light" to LightColors)) {
            val surfaces = listOf(c.bg, c.containerLow, c.surface, c.raised, c.sunken)
            val text = listOf(c.fg, c.fgMuted, c.accent, c.ok, c.warn, c.err, c.agent, c.info)
            check(name, 4.5, text.flatMap { t -> surfaces.map { t to it } })
            check(
                name,
                3.0,
                listOf(
                    c.fgFaint,
                    c.borderStrong,
                    c.work,
                    c.personal
                ).flatMap { t -> listOf(c.bg, c.surface).map { t to it } }
            )
            val areas = listOf(c.cTask, c.cMeeting, c.cKnowledge, c.cJob, c.cTravel, c.cFinance)
            check("$name area", 3.0, areas.flatMap { t -> listOf(c.bg, c.surface, c.groupCard).map { t to it } })
            check(
                name,
                4.5,
                listOf(
                    c.onAccent to c.accent, c.onPrimaryContainer to c.primaryContainer,
                    c.onSecondaryContainer to c.accentSoft,
                    c.inverseOnSurface to c.inverseSurface, c.inversePrimary to c.inverseSurface,
                    c.onOkContainer to c.okContainer, c.onWarnContainer to c.warnContainer,
                    c.onErrContainer to c.errContainer, c.onAgentContainer to c.agentContainer,
                    c.onInfoContainer to c.infoContainer, c.onErr to c.err, c.onAgent to c.agent,
                    c.fgMuted to c.accentSoft,
                ),
            )
        }
    }

    @Test fun syntaxMeetsContrastOnCode() {
        for ((name, c) in listOf("dark" to DarkColors, "light" to LightColors)) {
            val syn =
                listOf(
                    c.synKeyword, c.synString, c.synOperator, c.synNumber, c.synComment, c.synType, c.synProperty,
                    c.synDefinition, c.synInvalid
                )
            check("$name syn", 4.5, syn.flatMap { t -> listOf(c.bg, c.containerLowest, c.surface).map { t to it } })
        }
    }

    // shared/fixtures/chart-colours.json: the series order and hex per theme, and 3:1 on bg for the line marks.
    @Test fun chartSeriesFollowTheFixture() {
        val fx = Json.parseToJsonElement(File("../../shared/fixtures/chart-colours.json").readText()).jsonObject
        fun hex(s: String) = Color(("FF" + s.removePrefix("#")).toLong(16))
        for ((name, c) in listOf("dark" to DarkColors, "light" to LightColors)) {
            val surface = hex(fx["surface"]!!.jsonObject[name]!!.jsonPrimitive.content)
            assertEquals(surface, c.bg)
            val series = listOf(c.chart1, c.chart2, c.chart3, c.chart4, c.chart5, c.chart6)
            val rows = fx["series"]!!.jsonArray.map { it.jsonObject }
            assertEquals(series.size, rows.size)
            rows.forEachIndexed { i, s ->
                val token = s["token"]!!.jsonPrimitive.content
                assertEquals("$token in $name", hex(s[name]!!.jsonPrimitive.content), series[i])
                if (s["line"]!!.jsonArray.any { it.jsonPrimitive.content == name }) {
                    assertTrue("$token line in $name", ratio(series[i], surface) >= 3.0)
                }
            }
        }
    }
}
