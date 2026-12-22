package no.pradhan.agentview.nativeapp.codex.wiki

// What never goes into the wiki or memory; mirrors shared/wiki/neverStore.ts, checked by
// shared/fixtures/never-store.json.

private const val PASS = "(?:password|passwd|passphrase|passord|pwd)"
private const val KEY = "(?:secret|token|(?:api|access|private)[ _-]?key)"
private const val QUOTE = "[\"'`]?"
private const val VALUE = """[^\s"'`=<>\$*%\{\(\[][^\s"'`]"""

private val ACCESS_KEYS = listOf(
    """sk-[A-Za-z0-9_-]{20,}""",
    """[rs]k_(?:live|test)_[A-Za-z0-9]{10,}""",
    """gh[oprsu]_[A-Za-z0-9]{20,}""",
    """github_pat_[A-Za-z0-9_]{20,}""",
    """glpat-[A-Za-z0-9_-]{20,}""",
    """xox[a-z]-[A-Za-z0-9-]{10,}""",
    """xapp-[A-Za-z0-9-]{10,}""",
    """(?:AKIA|ASIA)[A-Z0-9]{16}""",
    """AIza[A-Za-z0-9_-]{30,}""",
    """ya29\.[A-Za-z0-9_-]{20,}""",
    """npm_[A-Za-z0-9]{30,}""",
    """hf_[A-Za-z0-9]{30,}""",
    """lin_api_[A-Za-z0-9]{20,}""",
    """SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}""",
    """hooks\.slack\.com/services/[A-Z0-9]+/[A-Z0-9]+/[A-Za-z0-9]+""",
).joinToString("|", "(?:^|[^A-Za-z0-9])(?:", ")")

private fun anyCase(pattern: String) = Regex(pattern, RegexOption.IGNORE_CASE)

private val SHAPES = listOf(
    "a private key" to Regex("-----BEGIN [A-Z0-9 ]*PRIVATE KEY"),
    "a sign-in token" to
        Regex("""(?:^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"""),
    "an access key" to Regex(ACCESS_KEYS),
    "a login in a link" to Regex("""[A-Za-z][A-Za-z0-9+.-]*://[^\s/@:]*:[^\s/@]+@"""),
    "a password" to anyCase("""$PASS$QUOTE\s*=\s*$QUOTE$VALUE{3,}"""),
    "a password" to anyCase("""$KEY$QUOTE\s*=\s*$QUOTE$VALUE{7,}"""),
)

// A value after the word itself: only one with letters and digits counts, so a rule about passwords passes.
private val SAID = listOf(
    anyCase("""$PASS$QUOTE(?:\s*:\s*|\s+(?:is|er)\s+)$QUOTE([^\s"'`]{6,})"""),
    anyCase("""$KEY$QUOTE(?:\s*:\s*|\s+(?:is|er)\s+|\s+)$QUOTE([A-Za-z0-9_+=-]{16,})"""),
)
private val CARD = Regex(
    "(?:[3-6][0-9]{3}|2[2-7][0-9]{2})(?:(?:[ -][0-9]{4}){3}|[0-9]{9,15})|3[47][0-9]{2}[ -][0-9]{6}[ -][0-9]{5}"
)
private val NATIONAL = Regex("[0-9]{6}[ -]?[0-9]{5}")

// The weights of a Norwegian national id's digits for its first and its second check digit.
private val NATIONAL_WEIGHTS = listOf("3761894521", "54327654321").map(::digits)
private const val ID_MODULUS = 11

// The digit sum of twice each digit, and the modulus of a card number.
private val DOUBLED = digits("0246813579")
private const val CARD_MODULUS = 10

private val EMAIL = Regex("""[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}""")

private fun letter(c: Char) = c in 'a'..'z' || c in 'A'..'Z'
private fun digit(c: Char) = c in '0'..'9'
private fun digits(v: String) = v.filter(::digit).map { it - '0' }

private fun mixed(v: String) = v.any(::letter) && v.any(::digit) && "://" !in v

// The digits of each match that is not part of a longer word or number.
private fun numbers(text: String, re: Regex) = re.findAll(text).filter { m ->
    listOfNotNull(text.getOrNull(m.range.first - 1), text.getOrNull(m.range.last + 1))
        .none { letter(it) || digit(it) || it == '_' || it == '+' }
}.map { digits(it.value) }

private fun luhn(d: List<Int>) =
    d.reversed().mapIndexed { i, n -> if (i % 2 == 0) n else DOUBLED[n] }.sum() % CARD_MODULUS == 0

private fun nationalId(d: List<Int>) =
    NATIONAL_WEIGHTS.all { w -> w.withIndex().sumOf { (i, n) -> n * d[i] } % ID_MODULUS == 0 }

// The kind of thing in the text that is never stored, or null. The answer never repeats the text.
fun neverStore(text: String): String? =
    SHAPES.firstOrNull { it.second.containsMatchIn(text) }?.first ?: when {
        SAID.any { re -> re.findAll(text).any { mixed(it.groupValues[1]) } } -> "a password"
        numbers(text, CARD).any(::luhn) -> "a card number"
        numbers(text, NATIONAL).any(::nationalId) -> "a national id number"
        EMAIL.findAll(text).any { !it.value.startsWith("git@") } -> "an email address"
        else -> null
    }
