package no.pradhan.agentview.nativeapp.chat.transcript

private val SHAPES = listOf(
    "((" to "))", "([" to "])", "[[" to "]]", "[(" to ")]", "{{" to "}}",
    "[" to "]", "(" to ")", "{" to "}", ">" to "]",
)
private val SKIP = Regex("^(subgraph|end|classDef|class|style|linkStyle|click|direction)\\b")
private val ID = Regex("^\\s*([A-Za-z0-9_][\\w-]*)")
private val ARROW = Regex("^\\s*(-{2,}>|-{3,}|={2,}>|={3,}|-\\.+->|-\\.+-|--[ox])\\s*(?:\\|([^|]*)\\|)?")
private val TEXT_ARROW = Regex("^\\s*(--|==|-\\.)\\s*([^>\\-|.\\s][^|]*?)\\s*(-{2,}>|-{3,}|={2,}>|\\.+->|\\.+-)")

private fun unquote(s: String) = s.trim().removeSurrounding("\"").trim()

private class NodeRead(val id: String, val label: String?, val rest: String)

private fun readNode(s: String): NodeRead? {
    val m = ID.find(s) ?: return null
    val id = m.groupValues[1]
    val rest = s.substring(m.value.length)
    for ((open, close) in SHAPES) {
        if (!rest.startsWith(open)) continue
        val end = rest.indexOf(close, open.length)
        if (end < 0) return null
        return NodeRead(id, unquote(rest.substring(open.length, end)), rest.substring(end + close.length))
    }
    return NodeRead(id, null, rest)
}

private fun afterArrow(s: String): String? =
    (ARROW.find(s) ?: TEXT_ARROW.find(s))?.let { s.substring(it.value.length) }

fun flowchartLabels(src: String): List<String>? {
    val lines = src.split("\n").map { it.replace(Regex("%%.*$"), "").trim() }.filter { it.isNotEmpty() }
    if (lines.isEmpty() || !Regex("^(graph|flowchart)\\b").containsMatchIn(lines[0])) return null
    val labels = LinkedHashMap<String, String>()
    fun seen(n: NodeRead) {
        if (n.label != null) labels[n.id] = n.label else labels.putIfAbsent(n.id, n.id)
    }
    for (statement in lines.drop(1).flatMap { it.split(";") }) {
        val line = statement.trim()
        if (line.isEmpty() || SKIP.containsMatchIn(line)) continue
        var node = readNode(line) ?: continue
        seen(node)
        while (true) {
            val rest = afterArrow(node.rest) ?: break
            val next = readNode(rest) ?: break
            seen(next)
            node = next
        }
    }
    return labels.values.toList()
}

fun diagramSummary(src: String): String {
    val labels = (flowchartLabels(src) ?: emptyList()).take(
        SUMMARY_LABELS
    ).map { it.replace(Regex("\\s+"), " ").trim() }.filter { it.isNotEmpty() }
    return if (labels.isEmpty()) "Mermaid diagram" else labels.joinToString(" → ")
}

// The call the viewer runs in diagram.html: waits for window.render, then draws the source in the theme.
fun diagramRenderJs(src: String, dark: Boolean): String =
    "(function go(){if(typeof window.render==='function')window.render(${kotlinx.serialization.json.JsonPrimitive(
        src
    )},$dark);else setTimeout(go,50)})()"

private const val SUMMARY_LABELS = 3
