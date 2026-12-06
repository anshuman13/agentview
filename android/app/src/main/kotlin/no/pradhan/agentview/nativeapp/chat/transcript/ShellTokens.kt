package no.pradhan.agentview.nativeapp.chat.transcript

// Mirrors shared/text/shellTokens.ts, checked by shared/fixtures/shell-tokens.json.
enum class ShellKind { COMMAND, FLAG, STRING, VARIABLE, NUMBER, OPERATOR, COMMENT, PATH, TEXT }

data class ShellSpan(val kind: ShellKind, val text: String)

private val OPERATORS = listOf("&&", "||", ">>", ">&", "&>", "$(", "|", "&", ";", ">", "<", "(", ")")
private val STARTS_COMMAND = setOf("&&", "||", "$(", "|", "&", ";", "(")
private const val BREAK = " \t\n|&;<>()'\"$"
private val ASSIGN = Regex("^[A-Za-z_][A-Za-z0-9_]*=")
private val NUMBER = Regex("^\\d+(\\.\\d+)?$")

private fun isNameStart(c: Char) = c == '_' || c in 'A'..'Z' || c in 'a'..'z'
private fun isNameChar(c: Char) = isNameStart(c) || c in '0'..'9'

fun shellTokens(src: String): List<ShellSpan> {
    val out = mutableListOf<ShellSpan>()
    fun push(kind: ShellKind, text: String) {
        if (text.isEmpty()) return
        val last = out.lastOrNull()
        if (last != null && last.kind == kind) {
            out[out.size - 1] = ShellSpan(kind, last.text + text)
        } else {
            out.add(ShellSpan(kind, text))
        }
    }
    var i = 0
    var expectCommand = true
    var wordStart = true
    var inAssign = false
    while (i < src.length) {
        val c = src[i]
        if (c == ' ' || c == '\t' || c == '\n') {
            push(ShellKind.TEXT, c.toString())
            if (c == '\n') expectCommand = true
            wordStart = true
            inAssign = false
            i++
            continue
        }
        if (c == '#' && wordStart) {
            val end = src.indexOf('\n', i)
            val stop = if (end < 0) src.length else end
            push(ShellKind.COMMENT, src.substring(i, stop))
            i = stop
            continue
        }
        val op = OPERATORS.firstOrNull { src.startsWith(it, i) }
        if (op != null) {
            push(ShellKind.OPERATOR, op)
            if (op in STARTS_COMMAND) expectCommand = true
            wordStart = true
            inAssign = false
            i += op.length
            continue
        }
        wordStart = false
        if (c == '\'' || c == '"') {
            var j = i + 1
            while (j < src.length && src[j] != c) j += if (c == '"' && src[j] == '\\') 2 else 1
            val stop = minOf(j + 1, src.length)
            push(ShellKind.STRING, src.substring(i, stop))
            i = stop
            if (!inAssign) expectCommand = false
            continue
        }
        if (c == '$') {
            var j = i + 1
            if (j < src.length && src[j] == '{') {
                val end = src.indexOf('}', j)
                j = if (end < 0) src.length else end + 1
            } else if (j < src.length && isNameStart(src[j])) {
                while (j < src.length && isNameChar(src[j])) j++
            } else if (j < src.length && (src[j] in '0'..'9' || src[j] in "?!#@*$-")) j++
            push(if (j > i + 1) ShellKind.VARIABLE else ShellKind.TEXT, src.substring(i, j))
            i = j
            if (!inAssign) expectCommand = false
            continue
        }
        var j = i
        while (j < src.length && src[j] !in BREAK) j += if (src[j] == '\\') 2 else 1
        j = minOf(j, src.length)
        val word = src.substring(i, j)
        val assign = if (expectCommand) ASSIGN.find(word) else null
        when {
            assign != null -> {
                push(ShellKind.VARIABLE, assign.value.dropLast(1))
                push(ShellKind.OPERATOR, "=")
                push(ShellKind.TEXT, word.substring(assign.value.length))
                inAssign = true
            }
            inAssign -> push(ShellKind.TEXT, word)
            expectCommand -> {
                push(ShellKind.COMMAND, word)
                expectCommand = false
            }
            else -> push(wordKind(word), word)
        }
        i = j
    }
    return out
}

private fun wordKind(word: String): ShellKind = when {
    word.length > 1 && word[0] == '-' -> ShellKind.FLAG
    NUMBER.matches(word) -> ShellKind.NUMBER
    '/' in word || word.startsWith('~') -> ShellKind.PATH
    else -> ShellKind.TEXT
}
