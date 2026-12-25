package no.pradhan.agentview.nativeapp.bridge

import no.pradhan.agentview.nativeapp.ui.Codicons

// The text a label was found in, the index of the middle letter of the part that fits, and how many others fit as well.
data class Hit(val mark: Mark, val at: Int, val others: Int)

private class Letter(val c: Char, val at: Int, val apart: Boolean)

private fun letters(text: String): List<Letter> = text.indices.filter { !text[it].isWhitespace() }
    .map { Letter(text[it].lowercaseChar(), it, it == 0 || text[it - 1].isWhitespace()) }

private const val WHOLE = 0
private const val START = 1
private const val WORDS = 2
private const val ICON = 3
private const val PART = 4

// How well `text` holds `label`, lower is better, and the index of the middle letter of the part that does.
private fun rank(label: List<Letter>, text: List<Letter>): Pair<Int, Int>? {
    fun edge(i: Int) = i >= text.size || text[i].apart || !text[i].c.isLetterOrDigit()
    val n = label.size
    return (0..text.size - n).filter { i -> label.indices.all { text[i + it].c == label[it].c } }.map { i ->
        val rank = when {
            !edge(i + n) -> PART
            i == 0 && text.size == n -> WHOLE
            i == 0 -> START
            edge(i) -> WORDS
            else -> PART
        }
        rank to text[i + n / 2].at
    }.minByOrNull { it.first }
}

// The best fit, in the order of the Mac's `find` (desktop/app/src/shell/words/mod.rs): the whole text, its first words,
// words in it, an icon's name, and last a part of a word. Of equals the shortest text, then one that takes a tap, then
// the first in reading order. Case and spaces do not count.
fun find(label: String, marks: List<Mark>): Hit {
    val want = letters(label)
    if (want.isEmpty()) throw Refused(BAD_REQUEST, "an empty label")
    val icon = Codicons.codepoints[label.trim().lowercase()]
    val fits = marks.mapNotNull { mark ->
        val fit = when {
            mark.kind != Kind.Icon -> rank(want, letters(mark.text))
            icon != null && Codicons.codepoints[mark.text] == icon -> ICON to 0
            else -> null
        }
        fit?.let { (rank, at) -> Triple(rank, mark, at) }
    }
    val (rank, mark, at) = fits.minWithOrNull(
        compareBy(
            { it.first },
            { it.second.text.length },
            { !it.second.tap },
            { it.second.bounds.top },
            { it.second.bounds.left }
        )
    ) ?: throw Refused(NOT_FOUND, "nothing shows \"$label\". Shown: ${marks.joinToString(" | ") { it.said }}")
    return Hit(mark, at, fits.count { it.first == rank } - 1)
}
