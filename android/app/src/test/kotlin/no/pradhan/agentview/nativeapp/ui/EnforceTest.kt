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
 * Feature packages (everything outside ui/) build UI from ui/ composables and Tokens: no material3 imports and no
 * numeric .dp / .sp literals other than 0.dp and 1.dp. Existing violations sit in
 * src/test/resources/enforce-baseline.json (file -> rule -> count); the test fails when a count rises, a new file or
 * rule appears, or a count falls without the baseline being lowered, so the baseline only shrinks.
 */
class EnforceTest {
    private val module = listOf(File("."), File("app")).first { File(it, "src/main/kotlin").exists() }
    private val root = File(module, "src/main/kotlin/no/pradhan/agentview/nativeapp")
    private val baselineFile = File(module, "src/test/resources/enforce-baseline.json")

    private val unit = Regex("""(?<![\w.])(\d+(?:\.\d+)?)f?\.(dp|sp)\b""")

    /** Rule counts for one Kotlin source; line comments are ignored. */
    fun scan(code: String): Map<String, Int> {
        val out = sortedMapOf<String, Int>()
        fun add(rule: String) { out[rule] = (out[rule] ?: 0) + 1 }
        code.lines().forEach { raw ->
            val line = raw.substringBefore("//")
            if (line.trimStart().startsWith("import androidx.compose.material3")) add("material3-import")
            unit.findAll(line).forEach { m ->
                val n = m.groupValues[1].toDouble()
                if (m.groupValues[2] == "sp") add("raw-sp") else if (n != 0.0 && n != 1.0) add("raw-dp")
            }
        }
        return out
    }

    private fun scanAll(): Map<String, Map<String, Int>> = root.walkTopDown()
        .filter { it.isFile && it.extension == "kt" && !it.relativeTo(root).path.startsWith("ui${File.separator}") }
        .map { it.relativeTo(root).invariantSeparatorsPath to scan(it.readText()) }
        .filter { it.second.isNotEmpty() }
        .toMap(sortedMapOf())

    private fun json(counts: Map<String, Map<String, Int>>) = JsonObject(
        counts.mapValues { (_, r) -> JsonObject(r.mapValues { JsonPrimitive(it.value) }) }
    )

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
            val b = 14.sp; val c = Tokens.sp4; val d = x.dp
        """.trimIndent()
        assertEquals(mapOf("material3-import" to 1, "raw-dp" to 2, "raw-sp" to 1), scan(code))
    }
}
