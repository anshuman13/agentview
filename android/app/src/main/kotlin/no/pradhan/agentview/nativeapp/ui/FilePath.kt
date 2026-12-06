package no.pradhan.agentview.nativeapp.ui

import java.net.URLDecoder

// chat: the chat whose transcript named the path, so the file is read from that chat's folder;
// session: that chat's session, which finds its new live id after a host restart.
data class FilePath(val path: String, val line: Int? = null, val chat: String? = null, val session: String? = null)

private fun pathRegex(chars: String) = Regex(
    """((?:~|\.{1,2})?/?[^$chars:*?"<>|`]*\.[A-Za-z][A-Za-z0-9]{0,7})(?::(\d+)(?::\d+)?|#L(\d+))?"""
)
private val CODE_PATH = pathRegex("\\s")
private val LINK_PATH = pathRegex("\\n")
private val URL_SCHEME = Regex("^[a-z][a-z0-9+.-]*:", RegexOption.IGNORE_CASE)
private val BARE_FILE = Regex("""\.(md|markdown|mdx|csv|tsv)$""", RegexOption.IGNORE_CASE)

// The regex group that holds the line number when the second form of the path matched.
private const val LINK_LINE_GROUP = 3

// A file path a reply names (web filePath in md.ts), checked by shared/fixtures/file-path.json. A link target may hold
// spaces.
fun filePath(text: String, link: Boolean = false): FilePath? {
    val m = (if (link) LINK_PATH else CODE_PATH).matchEntire(text.trim()) ?: return null
    val path = m.groupValues[1]
    if (URL_SCHEME.containsMatchIn(text) || "//" in path) return null
    if ('/' !in path && !BARE_FILE.containsMatchIn(path)) return null
    val line = (m.groups[2] ?: m.groups[LINK_LINE_GROUP])?.value?.toIntOrNull()?.takeIf { it > 0 }
    return FilePath(path.removePrefix("./"), line)
}

// A link target percent-decoded like web decodeURI, or as written when it is not valid encoding.
fun decodedTarget(url: String): String = runCatching {
    URLDecoder.decode(url.replace("+", "%2B"), "UTF-8")
}.getOrDefault(url)
