package no.pradhan.agentview.nativeapp.ui

// ' ' kept, '-' removed, '+' added.
data class DiffLine(val mark: Char, val text: String)

const val MAX_DIFF_LINES = 200
private const val LINE_DIFF_MAX_CELLS = 250_000

fun lineDiff(a: String, b: String): List<DiffLine> {
    val x = if (a.isEmpty()) emptyList() else a.split('\n')
    val y = if (b.isEmpty()) emptyList() else b.split('\n')
    return diffLines(x, y)
}

// How many lines the rest of `x` from i and the rest of `y` from j have in common, by i and j.
private fun commonAfter(x: List<String>, y: List<String>): Array<IntArray> {
    val l = Array(x.size + 1) { IntArray(y.size + 1) }
    for (i in x.indices.reversed()) {
        for (j in y.indices.reversed()) {
            l[i][j] = if (x[i] == y[j]) l[i + 1][j + 1] + 1 else maxOf(l[i + 1][j], l[i][j + 1])
        }
    }
    return l
}

private fun diffLines(x: List<String>, y: List<String>): List<DiffLine> {
    val n = x.size
    val m = y.size
    if (n.toLong() * m > LINE_DIFF_MAX_CELLS) return longDiff(x, y)
    val l = commonAfter(x, y)
    val out = mutableListOf<DiffLine>()
    var i = 0
    var j = 0
    while (i < n || j < m) {
        when {
            i < n && j < m && x[i] == y[j] -> {
                out += DiffLine(' ', x[i])
                i++
                j++
            }
            i < n && (j == m || l[i + 1][j] >= l[i][j + 1]) -> out += DiffLine('-', x[i++])
            else -> out += DiffLine('+', y[j++])
        }
    }
    return out
}

private val TOKEN = Regex("\\s+|\\S+")

private fun tokens(s: String) = TOKEN.findAll(s).map { it.value }.toList()

// The words of each text that the other does not have. Marked words next to each other are one range. Cases in
// shared/fixtures/two-texts.json; the desktop has the same in diff/rules.rs.
fun wordMarks(a: String, b: String): Pair<List<IntRange>, List<IntRange>> {
    val diff = diffLines(tokens(a), tokens(b))
    return marked(diff.filter { it.mark != '+' }) to marked(diff.filter { it.mark != '-' })
}

private fun marked(side: List<DiffLine>): List<IntRange> {
    val out = mutableListOf<IntRange>()
    var at = 0
    var joins = false
    for ((mark, text) in side) {
        val start = at
        at += text.length
        if (text.isBlank()) continue
        val from = if (joins && mark != ' ') out.removeAt(out.lastIndex).first else start
        joins = mark != ' '
        if (joins) out += from until at
    }
    return out
}

// Each line that is there once, with its place.
private fun once(lines: List<String>): Map<String, Int> =
    lines.withIndex().groupBy({ it.value }, { it.index }).filterValues { it.size == 1 }.mapValues { it.value.first() }

// The longest run of lines that are there once on both sides and in the same order, as places in `x` and `y`.
private fun anchors(x: List<String>, y: List<String>): List<Pair<Int, Int>> {
    val inX = once(x)
    val inY = once(y)
    val pairs = x.withIndex().filter { it.value in inX }.mapNotNull { (i, l) -> inY[l]?.let { i to it } }
    // For each length the pair that ends the best run of it, and for each pair the one before it in its run.
    val ends = mutableListOf<Int>()
    val before = IntArray(pairs.size)
    pairs.forEachIndexed { k, (_, j) ->
        val at = -ends.binarySearch { pairs[it].second.compareTo(j) } - 1
        before[k] = if (at > 0) ends[at - 1] else -1
        if (at < ends.size) ends[at] = k else ends += k
    }
    return generateSequence(ends.lastOrNull()) { before[it].takeIf { b -> b >= 0 } }
        .map { pairs[it] }.toList().asReversed()
}

// Too long to compare every line with every other: the lines that are there once hold the two sides together, and only
// what is between them is compared. Without such a line all of it is replaced.
private fun longDiff(x: List<String>, y: List<String>): List<DiffLine> {
    val run = anchors(x, y)
    if (run.isEmpty()) return x.map { DiffLine('-', it) } + y.map { DiffLine('+', it) }
    val out = mutableListOf<DiffLine>()
    var i = 0
    var j = 0
    for ((a, b) in run) {
        out += diffLines(x.subList(i, a), y.subList(j, b))
        out += DiffLine(' ', x[a])
        i = a + 1
        j = b + 1
    }
    return out + diffLines(x.subList(i, x.size), y.subList(j, y.size))
}
