package no.pradhan.agentview.nativeapp.codex.board

// shared/board/sketch.ts: the sketches and images in a card's text, each on a line of its own. Cases in
// shared/fixtures/board-sketch.json run in BoardCasesTest.

// Every part keeps the text it was read from, so what the rule does not know comes back as it was.
sealed interface TextPart {
    val text: String

    data class Plain(override val text: String) : TextPart
    data class Sketch(override val text: String, val name: String, val slug: String, val screen: String) : TextPart
    data class Image(override val text: String, val name: String, val path: String) : TextPart
}

// A screen that has a drawing in .mekk/designs/<slug>.
data class DrawnScreen(val slug: String, val screen: String, val name: String)

private const val KEBAB = "[a-z0-9]+(?:-[a-z0-9]+)*"
private val SKETCH = Regex("""^!\[([^\[\]]*)]\(sketch:($KEBAB)/($KEBAB)\)$""")
private val IMAGE = Regex("""^!\[([^\[\]]*)]\((.+)\)$""")
private val SCHEME = Regex("""^[A-Za-z][A-Za-z0-9+.-]*:""")
private val OLD = Regex("""^Drawing:[ \t]*(.+?)[ \t]+in[ \t]+\.mekk/designs/($KEBAB)/?$""")

// A path may have brackets, "image (1).png", but only in pairs: else the line has more than one link.
private fun paired(path: String): Boolean {
    var depth = 0
    for (c in path) {
        if (c == '(') depth++
        if (c == ')') depth--
        if (depth < 0) return false
    }
    return depth == 0
}

private fun readImage(text: String, line: String): TextPart? {
    val (name, path) = IMAGE.matchEntire(line)?.destructured ?: return null
    return if (SCHEME.containsMatchIn(path) || !paired(path)) null else TextPart.Image(text, name, path)
}

private fun readOld(text: String, line: String, screens: List<DrawnScreen>): TextPart? {
    val (said, slug) = OLD.matchEntire(line)?.destructured ?: return null
    val name = said.lowercase()
    val named = screens.filter { it.slug == slug && (it.name.lowercase() == name || it.screen == name) }
    return named.singleOrNull()?.let { TextPart.Sketch(text, it.name, slug, it.screen) }
}

private fun readLine(text: String, screens: List<DrawnScreen>): TextPart {
    val line = text.trim()
    val sketch = SKETCH.matchEntire(line)?.destructured?.let { (name, slug, screen) ->
        TextPart.Sketch(text, name, slug, screen)
    }
    return sketch ?: readImage(text, line) ?: readOld(text, line, screens) ?: TextPart.Plain(text)
}

fun readParts(text: String?, screens: List<DrawnScreen>): List<TextPart> {
    val parts = mutableListOf<TextPart>()
    for (line in text.orEmpty().split('\n')) {
        val part = readLine(line, screens)
        val last = parts.lastOrNull()
        if (part is TextPart.Plain && last is TextPart.Plain) {
            parts[parts.lastIndex] = TextPart.Plain("${last.text}\n$line")
        } else {
            parts += part
        }
    }
    return parts
}

fun writeParts(parts: List<TextPart>): String = parts.joinToString("\n") { it.text }

private fun label(name: String) = name.replace(Regex("[\r\n]+"), " ").replace('[', '(').replace(']', ')').trim()

fun sketchLine(name: String, slug: String, screen: String) = "![${label(name)}](sketch:$slug/$screen)"

fun imageLine(name: String, path: String) = "![${label(name)}]($path)"
