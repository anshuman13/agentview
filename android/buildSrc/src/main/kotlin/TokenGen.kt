package no.pradhan.agentview.tokens

import java.util.Locale

// Turns android/tokens.css into Kotlin: sizes, type, elevation and motion. The colours come from
// shared/design/colours.json (scripts/tokens.ts).
// The app is touch only, so the (pointer: coarse) overrides apply.
object TokenGen {
    private val NATIVE_SIZES = listOf(
        "buttonMd" to "44",
        "menuMin" to "200",
        "bar" to "3",
        "stroke" to "1.5",
        "strokeBold" to "2",
        "gapXs" to "2",
        "buttonLg" to "56",
        "emptyHint" to "320",
        "loadingTop" to "230",
        "fab" to "56",
        "leadWidth" to "24",
        "ringText" to "50",
        "timeW" to "44",
        "statusW" to "70",
        "dot" to "8",
        "stateIcon" to "16",
        "arc" to "12",
        "handleWidth" to "36",
        "handleHeight" to "4",
        "scrollShort" to "160",
        "scrollMid" to "240",
        "scrollTall" to "320",
        "scrollMax" to "440",
        "imageMax" to "280",
        "tableCell" to "140",
        "fileError" to "140",
        "subIndent" to "7",
        "spark" to "120",
        "rowLined" to "50",
        "rowOne" to "56",
        "rowTwo" to "72",
        "rowThree" to "88",
        "barAlone" to "88",
        "fabClear" to "88",
        "pageMax" to "760",
    )

    // Material wins over the touch tokens in the native app (docs/design-system.md, Phone).
    private val NATIVE_OVERRIDES = mapOf(
        "sp-3" to "8px", "sp-5" to "12px", "sp-7" to "16px",
        "touch-sm" to "48px", "touch-md" to "48px", "touch" to "48px",
        "control-sm" to "32px", "control-md" to "40px", "control-lg" to "48px", "tabbar-h" to "64px",
        "icon-sm" to "18px", "icon" to "20px", "icon-md" to "24px", "icon-lg" to "24px",
    )

    // What a new chat is told, on its page.
    private const val WORDS_SIZE = 18

    // Type roles on a 4dp line grid: size, line height, and a weight when it differs from the CSS.
    private val NATIVE_TYPE = mapOf(
        "large-title" to Triple(32, 40, null), "display" to Triple(28, 36, null), "title" to Triple(20, 28, 600),
        "headline" to Triple(16, 24, 600), "body" to Triple(16, 24, null), "callout" to Triple(14, 20, 500),
        "subheadline" to Triple(14, 20, null), "meta" to Triple(14, 20, null), "footnote" to Triple(14, 20, null),
        "caption" to Triple(12, 16, null), "label" to Triple(12, 16, 500), "reading" to Triple(16, 24, null),
        "words" to Triple(WORDS_SIZE, 28, 400),
    )

    // Tokens no Android code reads, by Kotlin name; they stay in tokens.css for the record but are not generated.
    private val DROP = setOf(
        "rowH", "fsLargeTitle", "fsTitle1", "fsTitle2", "fsTitle3", "fsBody", "fsCallout", "fsFootnote",
        "fsCaption2", "fs2xs", "codeFs", "fsXs", "fsLg", "fs2xl", "fs3xl", "fs4xl", "fs5xl", "fs6xl", "lhNone",
        "lhTight", "lhRelaxed", "lhLoose", "lineMd", "lineLg", "trackingTight", "tracking", "trackingWide",
        "trackingWider", "iconHero", "sizeXs", "sizeSm", "sizeMd", "sizeLg", "sizeBar", "activitybarW", "pageW",
        "columnW", "avatarSm", "avatarMd", "avatarLg", "toastOffset", "toastOffsetPhone", "shadowLg",
        "durHover", "durDialog", "stateFocus", "statePress", "focusRing",
        "focusOffset", "focusOffsetInset",
    )

    class Block(val selectors: List<String>, val media: String?, val decls: LinkedHashMap<String, String>)

    private val skip =
        listOf("safe-", "z-", "font", "mono", "pulse", "ease", "row-title", "row-meta", "type-", "radius-round")
    private val textUnits = listOf("fs-", "line-")
    private const val TOUCH = "(pointer: coarse)"

    fun parse(css: String): List<Block> = blocks(
        css.replace(Regex("/\\*.*?\\*/", RegexOption.DOT_MATCHES_ALL), ""),
        null
    )

    private fun blocks(css: String, media: String?): List<Block> {
        val out = ArrayList<Block>()
        var i = 0
        while (true) {
            val open = css.indexOf('{', i)
            if (open < 0) break
            val head = css.substring(i, open).trim()
            var depth = 1
            var j = open + 1
            while (j < css.length && depth > 0) {
                if (css[j] == '{') depth++ else if (css[j] == '}') depth--
                j++
            }
            val body = css.substring(open + 1, j - 1)
            if (head.startsWith("@media")) {
                out += blocks(body, head.removePrefix("@media").trim())
            } else if (!head.startsWith("@")) {
                val decls = LinkedHashMap<String, String>()
                for (d in body.split(';')) {
                    val k = d.substringBefore(':').trim()
                    if (k.startsWith("--")) decls[k.removePrefix("--")] = d.substringAfter(':').trim()
                }
                out += Block(head.split(',').map { it.trim() }, media, decls)
            }
            i = j
        }
        return out
    }

    fun vars(blocks: List<Block>): LinkedHashMap<String, String> {
        val out = LinkedHashMap<String, String>()
        for (b in blocks) {
            if (b.media != null && b.media != TOUCH) continue
            if (":root" in b.selectors) out.putAll(b.decls)
        }
        return out
    }

    fun resolve(value: String, vars: Map<String, String>, depth: Int = 0): String? {
        if (depth > 20) return null
        val m = Regex("var\\(--([\\w-]+)(?:,\\s*([^()]*))?\\)").find(value) ?: return value
        val sub = vars[m.groupValues[1]]?.let {
            resolve(it, vars, depth + 1)
        } ?: m.groupValues[2].ifEmpty { null } ?: return null
        return resolve(value.replaceRange(m.range, sub), vars, depth + 1)
    }

    fun camel(name: String): String {
        val parts = name.split('-').filter { it.isNotEmpty() }
        return parts.first() + parts.drop(1).joinToString("") { it.replaceFirstChar(Char::uppercaseChar) }
    }

    private fun num(d: Double): String = if (d == Math.floor(d)) {
        d.toLong().toString()
    } else {
        String.format(
            Locale.US,
            "%s",
            d.toBigDecimal().stripTrailingZeros().toPlainString()
        )
    }

    fun scale(name: String, value: String): String? {
        if (skip.any { name.startsWith(it) }) return null
        val id = camel(name)
        Regex("^(-?[\\d.]+)px$").find(value)?.let { m ->
            val unit = if (textUnits.any { name.startsWith(it) }) "sp" else "dp"
            return "val $id = ${num(m.groupValues[1].toDouble())}.$unit"
        }
        Regex(
            "^0 ([\\d.]+)px ([\\d.]+)px$"
        ).find(value)?.let { return "val $id = ${num(it.groupValues[2].toDouble() / 2)}.dp" }
        Regex("^(-?[\\d.]+)em$").find(value)?.let { return "val $id = ${num(it.groupValues[1].toDouble())}f" }
        Regex("^(\\d+)ms$").find(value)?.let { return "const val $id = ${it.groupValues[1]}" }
        Regex("^cubic-bezier\\(([^)]*)\\)$").find(value)?.let { m ->
            return "val $id = CubicBezierEasing(${m.groupValues[1].split(
                ','
            ).joinToString(", ") { num(it.trim().toDouble()) + "f" }})"
        }
        Regex("^([\\d.]+)%$").find(value)?.let { return "val $id = ${num(it.groupValues[1].toDouble() / 100)}f" }
        Regex(
            "^([\\d.]+)$"
        ).find(value)?.let { if (name.startsWith("lh")) return "val $id = ${num(it.groupValues[1].toDouble())}f" }
        return null
    }

    private val roles =
        listOf(
            "large-title", "title", "headline", "body", "callout", "subheadline", "footnote", "caption", "meta",
            "display", "label", "reading", "words"
        )

    fun generate(source: String, pkg: String): String {
        val vars = vars(parse(source))
        vars.putAll(NATIVE_OVERRIDES)
        val scales = vars.keys.filter { camel(it) !in DROP }.mapNotNull { k ->
            resolve(vars.getValue(k), vars)?.let { scale(k, it) }
        }
        val types = roles.mapNotNull { r ->
            val native = NATIVE_TYPE[r]
            val css = { part: String -> resolve("var(--type-$r-$part)", vars) }
            val size = native?.first?.toDouble()
                ?: css("size")?.removeSuffix("px")?.toDoubleOrNull()
                ?: return@mapNotNull null
            val line = native?.second?.toDouble()
                ?: (Math.round(size * (css("line")?.toDoubleOrNull() ?: 1.0) * 10) / 10.0)
            val weight = native?.third ?: css("weight")?.toIntOrNull() ?: 400
            "val ${camel(
                r
            )} = TextStyle(fontFamily = AppFont, fontSize = ${num(
                size
            )}.sp, lineHeight = ${num(line)}.sp, fontWeight = FontWeight($weight))"
        }
        return buildString {
            appendLine(
                "// Generated by ./gradlew generateTokens from android/tokens.css. Do not edit."
            )
            appendLine("package $pkg")
            appendLine()
            appendLine("import androidx.compose.animation.core.CubicBezierEasing")
            appendLine("import androidx.compose.ui.text.TextStyle")
            appendLine("import androidx.compose.ui.text.font.FontWeight")
            appendLine("import androidx.compose.ui.unit.dp")
            appendLine("import androidx.compose.ui.unit.sp")
            appendLine()
            appendLine("object Tokens {")
            scales.forEach { appendLine("    $it") }
            appendLine("    // Sizes tokens.css does not have.")
            NATIVE_SIZES.forEach { (name, dp) -> appendLine("    val $name = $dp.dp") }
            appendLine("}")
            appendLine()
            appendLine("object Type {")
            types.forEach { appendLine("    $it") }
            appendLine("}")
        }
    }
}
