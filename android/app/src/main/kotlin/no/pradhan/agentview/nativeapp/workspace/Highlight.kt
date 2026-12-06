package no.pradhan.agentview.nativeapp.workspace

// A line-based syntax highlighter for code on the phone, coloured with the --syn-* tokens. Language ids come from
// codeLang, the mirror of shared/text/codeLangs.ts; the kinds match web's kindOf, both checked by
// shared/fixtures/code-colors.json.
enum class Syn { Keyword, Str, Num, Comment, Type, Property, Definition, Operator, Invalid }

data class SynSpan(val start: Int, val end: Int, val syn: Syn)

enum class Lang { CLike, Python, Shell, Json, Yaml, Toml, Ini, Css, Scss, Sql, Markup, Markdown, Diff, Plain }

private val ALIASES: Map<String, List<String>> = mapOf(
    "ts" to listOf("ts", "mts", "cts", "typescript"),
    "tsx" to listOf("tsx"),
    "js" to listOf("js", "mjs", "cjs", "javascript", "node"),
    "jsx" to listOf("jsx"),
    "py" to listOf("py", "pyi", "python", "python3"),
    "json" to listOf("json", "jsonc", "json5", "jsonl"),
    "yaml" to listOf("yaml", "yml"),
    "toml" to listOf("toml"),
    "sh" to listOf("sh", "bash", "zsh", "fish", "shell", "console", "shellscript"),
    "sql" to listOf("sql", "psql", "postgres", "postgresql", "sqlite"),
    "go" to listOf("go", "golang"),
    "rs" to listOf("rs", "rust"),
    "kt" to listOf("kt", "kts", "kotlin", "gradle"),
    "java" to listOf("java"),
    "swift" to listOf("swift"),
    "c" to listOf("c", "h"),
    "cpp" to listOf("cpp", "cc", "cxx", "hpp", "hh", "c++"),
    "cs" to listOf("cs", "csharp", "c#"),
    "rb" to listOf("rb", "ruby", "gemfile", "rakefile"),
    "php" to listOf("php"),
    "html" to listOf("html", "htm", "vue", "svelte"),
    "xml" to listOf("xml", "svg", "plist"),
    "css" to listOf("css"),
    "scss" to listOf("scss", "less", "sass"),
    "md" to listOf("md", "markdown", "mdx"),
    "diff" to listOf("diff", "patch"),
    "dockerfile" to listOf("dockerfile", "docker", "containerfile"),
    "makefile" to listOf("makefile", "make", "mk"),
    "ini" to listOf("ini", "cfg", "conf", "properties", "editorconfig", "gitconfig"),
    "env" to listOf("env", "dotenv"),
)
private val BY_ALIAS = ALIASES.flatMap { (id, names) -> names.map { it to id } }.toMap()

// The language id of a fence tag ("typescript") or a file path ("src/a.ts", "Dockerfile", ".env.local"), or null.
fun codeLang(tagOrPath: String): String? {
    val name = tagOrPath.trim().lowercase().substringAfterLast('/')
    if (name.isEmpty()) return null
    if (name == ".env" || name.startsWith(".env.")) return "env"
    BY_ALIAS[name]?.let { return it }
    val dot = name.lastIndexOf('.')
    if (dot < 0) return null
    val base = name.substring(0, dot)
    if (base == "dockerfile" || base == "makefile") return BY_ALIAS[base]
    return BY_ALIAS[name.substring(dot + 1)]
}

fun langOfId(id: String?): Lang = when (id) {
    "ts", "tsx", "js", "jsx", "go", "rs", "kt", "java", "swift", "c", "cpp", "cs", "php" -> Lang.CLike
    "py", "rb", "dockerfile" -> Lang.Python
    "sh", "makefile" -> Lang.Shell
    "json" -> Lang.Json
    "yaml" -> Lang.Yaml
    "toml" -> Lang.Toml
    "ini", "env" -> Lang.Ini
    "css" -> Lang.Css
    "scss" -> Lang.Scss
    "sql" -> Lang.Sql
    "html", "xml" -> Lang.Markup
    "md" -> Lang.Markdown
    "diff" -> Lang.Diff
    else -> Lang.Plain
}

fun langOf(path: String): Lang = langOfId(codeLang(path))

private val CLIKE_KEYWORDS = setOf(
    "abstract", "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "data", "default",
    "defer", "delete", "do", "else",
    "enum", "export", "extends", "final", "finally", "fn", "for", "from", "fun", "func", "function", "go", "if", "impl",
    "implements", "import",
    "in", "instanceof", "interface", "internal", "is", "let", "match", "mod", "mut", "new", "nil", "null", "object",
    "open", "override", "package",
    "private", "protected", "pub", "public", "return", "sealed", "self", "static", "struct", "super", "suspend",
    "switch", "this", "throw", "throws",
    "trait", "try", "type", "typeof", "use", "val", "var", "void", "when", "where", "while", "yield", "namespace",
    "using", "virtual",
)
private val PY_KEYWORDS = setOf(
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except",
    "finally", "for", "from",
    "global", "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass", "raise", "return", "try",
    "while", "with", "yield",
    "FROM", "RUN", "COPY", "ADD", "WORKDIR", "ENV", "ARG", "CMD", "ENTRYPOINT", "EXPOSE", "USER", "end", "do", "then",
    "module", "require", "unless",
)
private val SH_KEYWORDS =
    setOf(
        "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until", "case", "esac", "function",
        "return", "export", "local"
    )
private val SQL_KEYWORDS = setOf(
    "select", "from", "where", "and", "or", "not", "insert", "into", "values", "update", "set", "delete", "create",
    "table", "alter", "drop", "index",
    "join", "left", "right", "inner", "outer", "on", "group", "by", "order", "having", "limit", "offset", "as",
    "distinct", "null", "is", "in", "case",
    "when", "then", "else", "end", "with", "union", "all", "primary", "key", "foreign", "references", "default",
)
private val BOOLEANS = setOf("true", "false", "True", "False")
private val DEFINERS = setOf("function", "fun", "fn", "func", "def")

private fun keywordsOf(lang: Lang) = when (lang) {
    Lang.CLike -> CLIKE_KEYWORDS
    Lang.Python -> PY_KEYWORDS
    Lang.Shell -> SH_KEYWORDS
    Lang.Json, Lang.Yaml -> setOf("null")
    else -> emptySet()
}

private fun lineComment(lang: Lang) = when (lang) {
    Lang.CLike, Lang.Scss -> "//"
    Lang.Python, Lang.Shell, Lang.Yaml, Lang.Toml, Lang.Ini -> "#"
    Lang.Sql -> "--"
    else -> null
}

// Where a block comment opens and closes, or null for none.
private fun blockComment(lang: Lang) = when (lang) {
    Lang.CLike, Lang.Css, Lang.Scss, Lang.Sql -> "/*" to "*/"
    Lang.Markup, Lang.Markdown -> "<!--" to "-->"
    else -> null
}

private val DIFF_META =
    Regex("^(diff |index |@@|new file|deleted file|similarity |rename |old mode|new mode|Binary files)")

private fun diffSyn(line: String, prev: String?, next: String?): Syn? = when {
    DIFF_META.containsMatchIn(line) -> Syn.Comment
    line.startsWith("--- ") && next.orEmpty().startsWith("+++ ") -> Syn.Comment
    line.startsWith("+++ ") && prev.orEmpty().startsWith("--- ") -> Syn.Comment
    line.startsWith("+") -> Syn.Str
    line.startsWith("-") -> Syn.Property
    else -> null
}

// Unified diff text: added, removed and header lines (mirror of shared/text/diffLines.ts).
fun isUnifiedDiff(text: String): Boolean {
    val lines = text.trimStart().split('\n', limit = 3)
    return Regex("^(diff --git |@@ )").containsMatchIn(lines[0]) || (
        lines[0].startsWith("--- ") && lines.getOrElse(1) {
            ""
        }.startsWith("+++ ")
        )
}

fun diffKinds(text: String): List<String> {
    val lines = text.split('\n')
    return lines.mapIndexed { i, l ->
        when (diffSyn(l, lines.getOrNull(i - 1), lines.getOrNull(i + 1))) {
            Syn.Comment -> "meta"
            Syn.Str -> "add"
            Syn.Property -> "del"
            else -> "plain"
        }
    }
}

private fun lineStartKey(line: String, i: Int, j: Int, sep: Char): Boolean {
    return line.substring(0, i).isBlank() && line.substring(j).trimStart().startsWith(sep)
}

private val DASH_WORDS = setOf(Lang.Yaml, Lang.Css, Lang.Scss, Lang.Markup, Lang.Ini)

// The spans of one line, and whether a block comment is still open at its end.
fun highlightLine(line: String, lang: Lang, inBlock: Boolean = false): Pair<List<SynSpan>, Boolean> {
    val n = line.length
    return when {
        lang == Lang.Plain -> emptyList<SynSpan>() to false
        lang == Lang.Diff -> listOfNotNull(diffSyn(line, null, null)?.let { SynSpan(0, n, it) }) to false
        lang == Lang.Markdown && line.startsWith("#") -> listOf(SynSpan(0, n, Syn.Property)) to false
        else -> LineScan(line, lang).scan(inBlock)
    }
}

// One pass over a line: each step colours the token at i and moves past it.
private class LineScan(val line: String, val lang: Lang) {
    val n = line.length
    val out = mutableListOf<SynSpan>()
    val keywords = keywordsOf(lang)
    val comment = lineComment(lang)
    val block = blockComment(lang)
    var i = 0
    var prevWord = ""
    var inTag = false

    fun scan(inBlock: Boolean): Pair<List<SynSpan>, Boolean> {
        if (inBlock && block != null && !closeBlock(0, 0, block.second)) return out to true
        if (lang == Lang.Markdown) return out to false
        while (i < n) step()?.let { return out to it }
        return out to false
    }

    // Colours from `from` to the first `close` at or after `search`; false when the comment stays open past the line.
    private fun closeBlock(from: Int, search: Int, close: String): Boolean {
        val end = line.indexOf(close, search)
        if (end < 0) {
            out += SynSpan(from, n, Syn.Comment)
            return false
        }
        out += SynSpan(from, end + close.length, Syn.Comment)
        i = end + close.length
        return true
    }

    private fun atLineStart() = line.substring(0, i).isBlank()

    private fun isLineComment(c: Char): Boolean {
        if (lang == Lang.Ini && c == ';' && atLineStart()) return true
        if (comment == null || !line.startsWith(comment, i)) return false
        return comment != "#" || i == 0 || line[i - 1].isWhitespace()
    }

    // Null to keep going, or whether a block comment is open when the line ends here.
    private fun step(): Boolean? {
        val c = line[i]
        when {
            block != null && line.startsWith(block.first, i) -> if (!closeBlock(
                    i,
                    i + block.first.length,
                    block.second
                )
            ) {
                return true
            }
            isLineComment(c) -> {
                out += SynSpan(i, n, Syn.Comment)
                return false
            }
            lang == Lang.Ini && c == '[' && atLineStart() -> iniSection()
            lang == Lang.Markup && markup(c) -> Unit
            c == '"' || c == '\'' || (c == '`' && lang == Lang.CLike) -> quoted(c)
            c.isDigit() && (i == 0 || !line[i - 1].isLetterOrDigit() && line[i - 1] != '_') -> number()
            c.isLetter() || c == '_' || c == '$' -> word()
            else -> {
                if (!c.isWhitespace()) prevWord = ""
                i++
            }
        }
        return null
    }

    private fun iniSection() {
        val end = line.indexOf(']', i).let { if (it < 0) n else it + 1 }
        out += SynSpan(i, end, Syn.Property)
        i = end
    }

    // Tag names in markup, and skipping text outside tags; false when c is left for the shared rules.
    private fun markup(c: Char): Boolean {
        when {
            c == '<' -> {
                var j = i + 1
                if (j < n && line[j] in "/?!") j++
                val start = j
                while (j < n && (line[j].isLetterOrDigit() || line[j] in "-_:.")) j++
                if (j > start) out += SynSpan(start, j, Syn.Type)
                inTag = true
                i = j
            }
            c == '>' -> {
                inTag = false
                i++
            }
            !inTag -> i++
            else -> return false
        }
        return true
    }

    private fun quoted(q: Char) {
        var j = i + 1
        while (j < n && line[j] != q) j += if (line[j] == '\\') 2 else 1
        val end = minOf(j + 1, n)
        val key = lang == Lang.Json && line.substring(end).trimStart().startsWith(":")
        out += SynSpan(i, end, if (key) Syn.Property else Syn.Str)
        i = end
    }

    private fun number() {
        var j = i + 1
        while (j < n && (line[j].isLetterOrDigit() || line[j] == '.' || line[j] == '_')) j++
        out += SynSpan(i, j, Syn.Num)
        i = j
    }

    private fun wordChar(ch: Char) = ch.isLetterOrDigit() || ch == '_' || ch == '$' || (ch == '-' && lang in DASH_WORDS)

    private fun word() {
        var j = i + 1
        while (j < n && wordChar(line[j])) j++
        val word = line.substring(i, j)
        val syn = keySyn(j) ?: wordSyn(word)
        if (syn != null) out += SynSpan(i, j, syn)
        prevWord = word
        i = j
    }

    // Keys and attributes, coloured by what follows the word at i..j.
    private fun keySyn(j: Int): Syn? {
        val after = line.substring(j)
        val before = line.substring(0, i).trim()
        return when (lang) {
            Lang.Markup -> if (after.trimStart().startsWith("=")) Syn.Property else null
            Lang.Yaml -> if (after.startsWith(":") && (before.isEmpty() || before == "-")) Syn.Definition else null
            Lang.Toml -> if (lineStartKey(line, i, j, '=')) Syn.Property else null
            Lang.Ini -> if (lineStartKey(line, i, j, '=')) Syn.Definition else null
            Lang.Css, Lang.Scss -> {
                val property = after.trimStart().startsWith(":") && (before.isEmpty() || before.last() in "{;")
                if (property) Syn.Property else null
            }
            else -> null
        }
    }

    private fun wordSyn(word: String): Syn? = when {
        lang == Lang.Markup -> null
        word in BOOLEANS && lang != Lang.Shell && lang != Lang.Sql -> Syn.Num
        word in keywords || (lang == Lang.Sql && word.lowercase() in SQL_KEYWORDS) -> Syn.Keyword
        prevWord in DEFINERS && (lang == Lang.CLike || lang == Lang.Python) -> Syn.Definition
        lang == Lang.CLike && word[0].isUpperCase() -> Syn.Type
        else -> null
    }
}

// Text over this length stays plain, as on web (HIGHLIGHT_MAX in codeHighlight.tsx).
const val HIGHLIGHT_MAX = 100_000

fun highlight(text: String, lang: Lang): List<List<SynSpan>> {
    if (text.length > HIGHLIGHT_MAX) return text.split('\n').map { emptyList() }
    val lines = text.split('\n')
    if (lang == Lang.Diff) {
        return lines.mapIndexed { i, l ->
            listOfNotNull(
                diffSyn(
                    l,
                    lines.getOrNull(i - 1),
                    lines.getOrNull(i + 1)
                )?.let {
                    SynSpan(0, l.length, it)
                }
            )
        }
    }
    var open = false
    return lines.map { line -> highlightLine(line, lang, open).also { open = it.second }.first }
}
