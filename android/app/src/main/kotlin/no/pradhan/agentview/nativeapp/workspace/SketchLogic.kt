package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.Serializable

// Mirrors shared/text/sketches.ts.
private val SKETCH_PATH = Regex("(?:^|/)\\.(mekk|agentview|claude)/sketches/[^/]+\\.html$")

fun isSketchPath(path: String) = SKETCH_PATH.containsMatchIn(path)

fun sketchName(path: String) = path.substring(path.lastIndexOf('/') + 1)

fun sketchTitle(name: String) = name.removeSuffix(".html")

private val PAGE_TITLE = Regex("<title\\b[^>]*>([^<]*)</title>", RegexOption.IGNORE_CASE)
private val PAGE_BODY = Regex("<(?:body|svg)\\b", RegexOption.IGNORE_CASE)
private val SPACE = Regex("\\s+")

// The title of the page, or the name of its file when it has none. An icon in the page can have a title too.
fun sketchHeading(html: String, path: String): String {
    val head = html.substring(0, PAGE_BODY.find(html)?.range?.first ?: html.length)
    val title = PAGE_TITLE.find(head)?.groupValues?.get(1).orEmpty()
        .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
        .replace(SPACE, " ").trim()
    return title.ifEmpty { sketchTitle(sketchName(path)) }
}

fun sketchOpenable(name: String, listed: List<String>) = '/' !in name && name.isNotEmpty() && name in listed

// The list shows a search box once it holds more than this many sketches.
const val SKETCH_SEARCH_MIN = 6

private val DASHES = Regex("[-_]+")

// A sketch matches when every word of the query is in its title, with dashes and underscores read as spaces.
fun sketchMatches(name: String, query: String): Boolean {
    val title = sketchTitle(name).lowercase().replace(DASHES, " ")
    return query.lowercase().split(
        Regex("\\s+")
    ).filter { it.isNotEmpty() }.all { title.contains(it.replace(DASHES, " ")) }
}

fun sketchRename(input: String): String? {
    val title = sketchTitle(input.trim()).trim()
    return if (title.isEmpty() || title.startsWith('.') || title.any {
            it == '/' || it == '\\' || it == '\u0000'
        }
    ) {
        null
    } else {
        "$title.html"
    }
}

const val MAX_SKETCH = 1_000_000

// Why a read sketch cannot be shown: "gone" (also a file that is not text), "large", or null when it can.
fun sketchProblem(length: Int, mtime: Double?, binary: Boolean): String? = when {
    binary || mtime == 0.0 -> "gone"
    length > MAX_SKETCH -> "large"
    else -> null
}

const val SKETCH_WIDE = 1280

@Serializable
data class SketchFile(val name: String, val path: String, val mtime: Double = 0.0)

private const val GUARD = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; " +
    "style-src 'unsafe-inline'; img-src data:; font-src data:\"><base target=\"_blank\">"

private val META = Regex("<meta\\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*>", RegexOption.IGNORE_CASE)
private val HTTP_EQUIV = Regex("\\bhttp-equiv\\b", RegexOption.IGNORE_CASE)
private val VIEWPORT = Regex("\\bname\\s*=\\s*[\"']?viewport\\b", RegexOption.IGNORE_CASE)
private val TARGET = Regex("([\\s/\"'])target\\s*=", RegexOption.IGNORE_CASE)
private val DOCTYPE = Regex("^\\s*<!doctype[^>]*>", RegexOption.IGNORE_CASE)

// The page a sketch frame shows: our own html and head come first, so the policy applies to everything the file adds.
// http-equiv metas
// (refresh) are removed and target attributes renamed, so no link or form can navigate the frame.
fun sketchDoc(html: String, theme: String): String {
    val clean = html.replace(META) {
        if (HTTP_EQUIV.containsMatchIn(it.value)) "" else it.value
    }.replace(TARGET, "$1data-target=")
    val doctype = DOCTYPE.find(clean)?.value ?: ""
    return "$doctype<html data-theme=\"$theme\"><head>$GUARD</head>${clean.substring(doctype.length)}"
}

// A WebView without scripts shows a page at 980px unless a viewport meta says otherwise; the desktop frame asks for
// 1280 in our own
// head, after the file's own viewport metas are removed.
fun sketchPage(html: String, theme: String, desktop: Boolean): String =
    if (desktop) widePage(html, theme, SKETCH_WIDE) else sketchDoc(html, theme)

// The page as wide as a screen of this many CSS pixels; the web view shrinks it to fit.
fun widePage(html: String, theme: String, width: Int): String {
    val own = html.replace(META) { if (VIEWPORT.containsMatchIn(it.value)) "" else it.value }
    val viewport = "<meta name=\"viewport\" content=\"width=$width\">"
    return sketchDoc(own, theme).replaceFirst("</head>", "$viewport</head>")
}

// The WebView settings a sketch frame needs off, so tests can check them without a WebView.
interface SketchSettings {
    var javaScript: Boolean
    var blockNetwork: Boolean
    var fileAccess: Boolean
    var contentAccess: Boolean
}

fun lockSketch(s: SketchSettings) {
    s.javaScript = false
    s.blockNetwork = true
    s.fileAccess = false
    s.contentAccess = false
}
