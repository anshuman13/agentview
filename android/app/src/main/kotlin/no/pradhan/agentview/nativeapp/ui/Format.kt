package no.pradhan.agentview.nativeapp.ui

// Text helpers every feature uses.
const val UNTITLED = "Untitled"

fun plural(n: Int, word: String, many: String = word + "s") = "$n ${if (n == 1) word else many}"

fun isoMillis(iso: String): Long = runCatching { java.time.Instant.parse(iso).toEpochMilli() }.getOrDefault(0L)

private const val AGO_MINUTE_MS = 60_000
private const val AGO_HOUR_MINUTES = 60
private const val AGO_DAY_MINUTES = 1440
private const val AGO_WEEK_MINUTES = 10080

// web/src/ui/util.tsx ago: "now", "5m", "3h", "2d", "1w".
fun agoShort(t: Long, now: Long, suffix: String = ""): String {
    if (t <= 0) return ""
    val m = maxOf(0L, (now - t) / AGO_MINUTE_MS)
    if (m < 1) return "now"
    val text = when {
        m < AGO_HOUR_MINUTES -> "${m}m"
        m < AGO_DAY_MINUTES -> "${Math.round(m / AGO_HOUR_MINUTES.toDouble())}h"
        m < AGO_WEEK_MINUTES -> "${Math.round(m / AGO_DAY_MINUTES.toDouble())}d"
        else -> "${Math.round(m / AGO_WEEK_MINUTES.toDouble())}w"
    }
    return text + suffix
}

private val NETWORK = Regex(
    "^(failed to fetch|load failed|networkerror|failed to connect|unable to resolve host" +
        "|unexpected end of stream|connection reset)",
    RegexOption.IGNORE_CASE
)
private val TIMEOUT = Regex(
    "^(timeout|(read|connect) timed out|the operation timed out|signal timed out)",
    RegexOption.IGNORE_CASE
)

// A load or write error in plain words (shared/chat/loadError.ts): a dropped link or a Mac that stopped answering;
// the server's own text is kept.
fun loadErrorText(raw: String) = when {
    NETWORK.containsMatchIn(raw) -> "Can't reach the Mac"
    TIMEOUT.containsMatchIn(raw) -> "The Mac took too long to answer"
    else -> raw
}
