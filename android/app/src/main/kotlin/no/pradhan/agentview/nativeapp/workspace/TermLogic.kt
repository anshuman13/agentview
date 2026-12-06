package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.net.protocolJson

private const val BRIGHT_OFFSET = 8
private const val CSI_PARAM_FIRST = 0x20
private const val TAB_WIDTH = 8
private const val FIRST_PRINTABLE = 0x20
private const val SGR_DEFAULT_FG = 39
private const val SGR_FG_FIRST = 30
private const val SGR_FG_LAST = 37
private const val SGR_BRIGHT_FG_FIRST = 90
private const val SGR_BRIGHT_FG_LAST = 97
private const val SGR_FG_EXTENDED = 38
private const val SGR_BG_EXTENDED = 48
private const val SGR_EXT_INDEXED = 5
private const val INDEXED_BASIC_COLORS = 16
private const val SGR_EXT_RGB_ARGS = 4
private const val CSI_PARAM_LAST = 0x3f
private const val DEL_CODE = 0x7f
private const val TERM_GONE_CODE = 4404
private const val TERM_RETRY_1_MS = 1000L
private const val TERM_RETRY_2_MS = 2000L
private const val TERM_RETRY_3_MS = 4000L
private const val TERM_RETRY_4_MS = 8000L
private const val TERM_RETRY_MAX_MS = 10000L

// A read view of a shell: enough of a VT100 to show prompts, output, colours and line edits.
// A colour is -1 for the default or 0..15 for the ANSI palette.
data class TermRun(val start: Int, val end: Int, val color: Int)
data class TermLine(val text: String, val runs: List<TermRun>)

class TermScreen(private val max: Int = 3000) {
    private val text = mutableListOf(StringBuilder())
    private val colors = mutableListOf(mutableListOf<Int>())
    private var row = 0
    private var col = 0
    private var top = 0
    private var color = -1
    private var pending = ""

    fun reset() {
        text.clear()
        colors.clear()
        text += StringBuilder()
        colors += mutableListOf<Int>()
        row = 0
        col = 0
        top = 0
        color = -1
        pending = ""
    }

    private fun line(r: Int): StringBuilder {
        while (text.size <= r) {
            text += StringBuilder()
            colors += mutableListOf<Int>()
        }
        return text[r]
    }

    private fun put(c: Char) {
        val l = line(row)
        val cs = colors[row]
        while (l.length < col) {
            l.append(' ')
            cs += -1
        }
        if (col < l.length) {
            l.setCharAt(col, c)
            cs[col] = color
        } else {
            l.append(c)
            cs += color
        }
        col++
    }

    private fun eraseLine(from: Int, to: Int) {
        val l = line(row)
        val cs = colors[row]
        val end = minOf(to, l.length)
        if (from >= end) return
        if (end == l.length) {
            l.setLength(from)
            while (cs.size > from) cs.removeAt(cs.size - 1)
        } else {
            for (i in from until end) {
                l.setCharAt(i, ' ')
                cs[i] = -1
            }
        }
    }

    private fun trim() {
        val over = text.size - max
        if (over <= 0) return
        repeat(over) {
            text.removeAt(0)
            colors.removeAt(0)
        }
        row = maxOf(0, row - over)
        top = maxOf(0, top - over)
    }

    private fun sgr(params: List<Int>) {
        var i = 0
        val ps = params.ifEmpty { listOf(0) }
        while (i < ps.size) {
            when (val p = ps[i]) {
                0, SGR_DEFAULT_FG -> color = -1
                in SGR_FG_FIRST..SGR_FG_LAST -> color = p - SGR_FG_FIRST
                in SGR_BRIGHT_FG_FIRST..SGR_BRIGHT_FG_LAST -> color = p - SGR_BRIGHT_FG_FIRST + BRIGHT_OFFSET
                SGR_FG_EXTENDED -> {
                    if (ps.getOrNull(i + 1) == SGR_EXT_INDEXED) {
                        val n = ps.getOrNull(i + 2) ?: 0
                        color = if (n < INDEXED_BASIC_COLORS) n else -1
                        i += 2
                    } else if (ps.getOrNull(i + 1) == 2) {
                        color = -1
                        i += SGR_EXT_RGB_ARGS
                    }
                }
                SGR_BG_EXTENDED -> i += if (ps.getOrNull(i + 1) == SGR_EXT_INDEXED) {
                    2
                } else if (ps.getOrNull(i + 1) == 2) {
                    SGR_EXT_RGB_ARGS
                } else {
                    0
                }
            }
            i++
        }
    }

    private fun csi(params: String, final: Char) {
        if (params.startsWith("?") || params.startsWith(">")) return
        val ps = params.split(';').map { it.toIntOrNull() ?: 0 }.let { if (params.isEmpty()) emptyList() else it }
        val n = maxOf(1, ps.firstOrNull() ?: 1)
        when (final) {
            'm' -> sgr(ps)
            'K' -> when (ps.firstOrNull() ?: 0) { 0 -> eraseLine(
                col,
                Int.MAX_VALUE
            )
                1 -> eraseLine(0, col + 1)
                else -> eraseLine(0, Int.MAX_VALUE) }
            'J' -> when (ps.firstOrNull() ?: 0) {
                0 -> {
                    eraseLine(
                        col,
                        Int.MAX_VALUE
                    )
                    while (text.size > row + 1) {
                        text.removeAt(text.size - 1)
                        colors.removeAt(colors.size - 1)
                    }
                }
                else -> {
                    top = text.size
                    row = top
                    col = 0
                    line(row)
                }
            }
            'A' -> row = maxOf(top, row - n)
            'B' -> {
                row += n
                line(row)
            }
            'C' -> col += n
            'D' -> col = maxOf(0, col - n)
            'G' -> col = n - 1
            'H', 'f' -> {
                row = top + maxOf(1, ps.getOrNull(0) ?: 1) - 1
                col = maxOf(1, ps.getOrNull(1) ?: 1) - 1
                line(
                    row
                )
            }
            'P' -> {
                val l = line(
                    row
                )
                val cs = colors[row]
                repeat(
                    minOf(n, maxOf(0, l.length - col))
                ) {
                    l.deleteCharAt(col)
                    cs.removeAt(col)
                }
            }
            'X' -> eraseLine(col, col + n)
            '@' -> {
                val l = line(
                    row
                )
                val cs = colors[row]
                if (col <= l.length) {
                    repeat(n) {
                        l.insert(col, ' ')
                        cs.add(col, -1)
                    }
                }
            }
        }
    }

    fun write(data: String) {
        val s = pending + data
        pending = ""
        var i = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '\u001b' -> {
                    if (i + 1 >= s.length) {
                        pending = s.substring(i)
                        return
                    }
                    when (s[i + 1]) {
                        '[' -> {
                            var j = i + 2
                            while (j < s.length && s[j].code in CSI_PARAM_FIRST..CSI_PARAM_LAST) j++
                            if (j >= s.length) {
                                pending = s.substring(i)
                                return
                            }
                            csi(s.substring(i + 2, j), s[j])
                            i = j
                        }
                        ']', 'P', '_', '^' -> {
                            var j = i + 2
                            while (j < s.length && s[j] != '\u0007' &&
                                !(s[j] == '\u001b' && s.getOrNull(j + 1) == '\\')
                            ) {
                                j++
                            }
                            if (j >= s.length) {
                                pending = s.substring(i)
                                return
                            }
                            i = if (s[j] == '\u0007') j else j + 1
                        }
                        '(', ')', '#' -> i += 2
                        else -> i += 1
                    }
                }
                c == '\n' -> {
                    row++
                    col = 0
                    line(row)
                    trim()
                }
                c == '\r' -> col = 0
                c == '\b' -> col = maxOf(0, col - 1)
                c == '\t' -> repeat(TAB_WIDTH - col % TAB_WIDTH) { put(' ') }
                c.code < FIRST_PRINTABLE || c.code == DEL_CODE -> Unit
                else -> put(c)
            }
            i++
        }
    }

    fun lines(): List<TermLine> = text.indices.map { r ->
        val cs = colors[r]
        val runs = mutableListOf<TermRun>()
        var start = 0
        for (k in 1..cs.size) if (k == cs.size || cs[k] != cs[start]) {
            if (cs[start] >= 0) runs += TermRun(start, k, cs[start])
            start = k
        }
        TermLine(text[r].toString(), runs)
    }.dropLastWhile { it.text.isEmpty() }
}

// The keys web/src/workspace/terminal/Terminal.tsx puts above the phone keyboard.
val TERM_KEYS =
    listOf(
        "Esc" to "\u001b",
        "Tab" to "\t",
        "^C" to "\u0003",
        "^D" to "\u0004",
        "Up" to "\u001b[A",
        "Down" to "\u001b[B",
        "Left" to "\u001b[D",
        "Right" to "\u001b[C"
    )

fun termInput(data: String) = buildJsonObject {
    put("t", "i")
    put("d", data)
}.toString()

@kotlinx.serialization.Serializable
data class TermTab(val id: String, val name: String = "")

fun parseTerms(body: String): List<TermTab> = protocolJson.decodeFromString(
    kotlinx.serialization.builtins.ListSerializer(TermTab.serializer()),
    body
)

fun wsOrigin(origin: String) = origin.replaceFirst(Regex("^http"), "ws")

// web/src/workspace/terminal/termReconnect.ts: 4404 means the terminal is gone, anything else retries with a growing
// delay.
fun termGone(code: Int) = code == TERM_GONE_CODE
private val DELAYS = listOf(TERM_RETRY_1_MS, TERM_RETRY_2_MS, TERM_RETRY_3_MS, TERM_RETRY_4_MS, TERM_RETRY_MAX_MS)
fun termDelay(attempt: Int) = DELAYS[minOf(attempt, DELAYS.size - 1)]
