package no.pradhan.agentview.nativeapp.ui

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * Structure rules for the app source, each applied to the files its scope matches (path relative to nativeapp/):
 * - feature packages (everything outside ui/) build UI from ui/ composables and Tokens: no material3 imports, no
 *   fully qualified androidx.compose.material3 names and no numeric .dp / .sp literals other than 0.dp and 1.dp;
 * - the old spacing tokens sp1/sp3/sp5/sp7 appear only in the generated ui/Tokens.kt;
 * - server calls (hub.api. or "/api/) live in net/, app/hub/ and *Api.kt files;
 * - suspend calls use attempt, not runCatching, which would swallow cancellation;
 * - net/ and ui/ sit below the features and import none of them;
 * - flows are collected with collectAsStateWithLifecycle, which stops when the app is in the background.
 * - every public PascalCase fun in ui/ is named in docs/design-system.md (undocumented).
 * Existing violations sit in src/test/resources/enforce-baseline.json (file -> rule -> count); the test fails when a
 * count rises, a new file or rule appears, or a count falls without the baseline being lowered, so it only shrinks.
 */
class EnforceTest {
    private val module = listOf(File("."), File("app")).first { File(it, "src/main/kotlin").exists() }
    private val root = File(module, "src/main/kotlin/no/pradhan/agentview/nativeapp")
    private val baselineFile = File(module, "src/test/resources/enforce-baseline.json")

    private val unit = Regex("""(?<![\w.])(\d+(?:\.\d+)?)f?\.(dp|sp)\b""")
    private val oldSpace = Regex("""\bTokens\.sp[1357]\b""")
    private val serverCall = Regex("""\bhub\.api\.|"/api/""")
    private val featureImport = Regex(
        """^\s*import\s+no\.pradhan\.agentview\.nativeapp\.(?:app|chat|codex|ops|sessions|workspace|finance|travel)\."""
    )
    private val swallowedCancel = Regex("""\brunCatching \{ (?:hub\.api|api|writes)\.""")
    private val collectAsState = Regex("""\bcollectAsState\(""")
    private val material3Name = Regex("""\bandroidx\.compose\.material3\.""")
    private val rawCanvas = Regex("""\bCanvas\(|\b(?:drawPath|drawLine|drawRect)\b""")
    private val localPart = Regex(
        """\bfun\s+(?:[\w.]+\.)?(?:[A-Z]\w*)?""" +
            """(?:Chart|Plot|Bars|Sparkline|Legend|Axis|Tile|Card|Meter|Gauge|Timeline)\s*\("""
    )

    /** One rule: the files it applies to (path relative to nativeapp/) and its violations in one line. */
    private class Rule(val name: String, val applies: (String) -> Boolean, val count: (String) -> Int)

    private val feature = { path: String -> !path.startsWith("ui/") }
    private val notTokens = { path: String -> path != "ui/Tokens.kt" }
    private val netOrUi = { path: String -> path.startsWith("net/") || path.startsWith("ui/") }
    private val notApi = { path: String ->
        !path.startsWith("net/") && !path.startsWith("app/hub/") && !path.substringAfterLast('/').endsWith("Api.kt")
    }

    private fun rawUnits(line: String, sp: Boolean) = unit.findAll(line).count { m ->
        val (n, u) = m.destructured
        if (sp) u == "sp" else u == "dp" && n.toDouble() !in setOf(0.0, 1.0)
    }

    private fun lineHas(found: Boolean) = if (found) 1 else 0

    private val rules = listOf(
        Rule("material3-import", feature) { lineHas(it.trimStart().startsWith("import androidx.compose.material3")) },
        Rule("material3-qualified", feature) {
            if (it.trimStart().startsWith("import ")) 0 else material3Name.findAll(it).count()
        },
        Rule("raw-dp", feature) { rawUnits(it, sp = false) },
        Rule("raw-sp", feature) { rawUnits(it, sp = true) },
        Rule("old-space-token", notTokens) { oldSpace.findAll(it).count() },
        Rule("server-call", notApi) { serverCall.findAll(it).count() },
        Rule("swallowed-cancel", { true }) { swallowedCancel.findAll(it).count() },
        Rule("package-direction", netOrUi) { lineHas(featureImport.containsMatchIn(it)) },
        Rule("collect-as-state", { true }) { collectAsState.findAll(it).count() },
        Rule("raw-canvas", feature) { rawCanvas.findAll(it).count() },
        Rule("local-part", feature) { localPart.findAll(it).count() },
    )

    /** Rule counts for one Kotlin source at [path]; line comments are ignored. */
    fun scan(path: String, code: String): Map<String, Int> {
        val lines = code.lines().map { it.substringBefore("//") }
        return rules.filter { it.applies(path) }
            .associate { r -> r.name to lines.sumOf(r.count) }
            .filterValues { it > 0 }
            .toSortedMap()
    }

    private fun scanAll(): Map<String, Map<String, Int>> = root.walkTopDown()
        .filter { it.isFile && it.extension == "kt" }
        .map { it.relativeTo(root).invariantSeparatorsPath.let { p -> p to scan(p, it.readText()) } }
        .filter { it.second.isNotEmpty() }
        .toMap(sortedMapOf())

    private fun json(counts: Map<String, Map<String, Int>>) = JsonObject(
        counts.mapValues { (_, r) -> JsonObject(r.mapValues { JsonPrimitive(it.value) }) }
    )

    private val publicFun = Regex("""^fun (?:\w+\.)?([A-Z]\w*[a-z]\w*)\(""", RegexOption.MULTILINE)

    /** Public PascalCase functions (composables) in one ui/ file that [doc] never names. */
    fun undocumented(code: String, doc: String): List<String> = publicFun.findAll(code).map { it.groupValues[1] }
        .filter { !Regex("""\b$it\b""").containsMatchIn(doc) }.toList()

    @Test fun everyUiComposableIsInTheDesignDoc() {
        val doc = File(module.absoluteFile.normalize().parentFile.parentFile, "docs/design-system.md").readText()
        val missing = File(root, "ui").walkTopDown().filter { it.isFile && it.extension == "kt" }
            .flatMap { f -> undocumented(f.readText(), doc).map { "ui/${f.name} $it" } }.sorted().toList()
        assertEquals(emptyList<String>(), missing)
    }

    @Test fun undocumentedFindsNamesTheDocLacks() {
        val code = "fun Tag(t: String) {}\nfun RowScope.Fab() {}\nprivate fun Local() {}\n" +
            "fun Panelx() {}\nfun TOKENS() {}"
        assertEquals(listOf("Fab", "Panelx"), undocumented(code, "`Tag` and `Panel`"))
    }

    @Test fun featurePackagesOnlyShrinkTheirBaseline() {
        val actual = scanAll()
        if (!baselineFile.exists()) {
            baselineFile.writeText(
                Json { prettyPrint = true }.encodeToString(JsonObject.serializer(), json(actual)) + "\n"
            )
        }
        val baseline = Json.parseToJsonElement(
            baselineFile.readText()
        ).jsonObject.mapValues { (_, r) -> r.jsonObject.mapValues { it.value.jsonPrimitive.int } }
        val problems = (actual.keys + baseline.keys).sorted().flatMap { file ->
            ((actual[file]?.keys ?: emptySet()) + (baseline[file]?.keys ?: emptySet())).sorted().mapNotNull { rule ->
                val now = actual[file]?.get(rule) ?: 0
                val was = baseline[file]?.get(rule) ?: 0
                when {
                    now > was -> "$file $rule: $now violations, baseline allows $was; use ui/ composables and Tokens"
                    now < was -> "$file $rule: down to $now from $was; lower enforce-baseline.json to $now"
                    else -> null
                }
            }
        }
        assertEquals(emptyList<String>(), problems)
    }

    @Test fun everyRuleFiresOnASample() {
        val code = """
            import androidx.compose.material3.Text
            import androidx.compose.foundation.layout.padding
            val a = Modifier.padding(12.dp).size(0.dp).border(1.dp, c).offset(2.5.dp) // 40.dp in a comment
            val b = 14.sp; val c = Tokens.sp4; val d = x.dp; val e = Tokens.sp3; val f = Tokens.sp12
            val g = hub.api.get("/api/repos"); val h = myhub.api.x
            runCatching { writes.send(x) }; runCatching { parse(x) }
            val i by flow.collectAsState(); val j by flow.collectAsStateWithLifecycle()
            PageHeader("Diagram", subtitle = { androidx.compose.material3.Text(summary, maxLines = 1) })
            import no.pradhan.agentview.nativeapp.chat.ROW_WINDOW
            import no.pradhan.agentview.nativeapp.net.Api
        """.trimIndent()
        assertEquals(
            mapOf(
                "collect-as-state" to 1,
                "material3-import" to 1,
                "material3-qualified" to 1,
                "old-space-token" to 1,
                "raw-dp" to 2,
                "raw-sp" to 1,
                "server-call" to 2,
                "swallowed-cancel" to 1,
            ),
            scan("chat/Sample.kt", code)
        )
        assertEquals(
            mapOf(
                "collect-as-state" to 1,
                "old-space-token" to 1,
                "package-direction" to 1,
                "server-call" to 2,
                "swallowed-cancel" to 1,
            ),
            scan("ui/Sample.kt", code)
        )
        assertEquals(
            mapOf("collect-as-state" to 1, "package-direction" to 1, "server-call" to 2, "swallowed-cancel" to 1),
            scan("ui/Tokens.kt", code)
        )
        val parts = """
            @Composable fun ValueChart(points: List<Float>) { Canvas(Modifier) { drawPath(p, c); drawLine(c, a, b) } }
            @Composable
            private fun RowScope.UsageMeter(f: Float) { Canvas(Modifier) { drawRect(c); drawRoundRect(c) } }
            @Composable fun TripCard() {}
            fun drawChart() {}
            @Composable fun Page() { LineChart(points); StatTile("Total", "1") }
        """.trimIndent()
        assertEquals(mapOf("local-part" to 3, "raw-canvas" to 5), scan("finance/Sample.kt", parts))
        assertEquals(emptyMap<String, Int>(), scan("ui/Charts.kt", parts))
        assertEquals(1, scan("net/Sample.kt", code)["package-direction"])
        listOf("net/Sample.kt", "app/hub/Sample.kt", "finance/FinanceApi.kt").forEach {
            assertEquals(null, scan(it, code)["server-call"])
        }
    }
}
