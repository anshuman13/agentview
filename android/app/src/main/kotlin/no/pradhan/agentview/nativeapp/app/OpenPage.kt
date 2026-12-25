package no.pradhan.agentview.nativeapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import no.pradhan.agentview.nativeapp.app.menu.MENU
import no.pradhan.agentview.nativeapp.app.menu.TOOLS
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.lookAtPageResultCmd
import java.math.BigDecimal
import java.math.RoundingMode

// What a chat reads with look_at_page of the page you had open before it. A page tells its text with TellPage. What a
// password or key field holds never goes in, and neither do your own amounts in Finance.

// More rows of one list than this say nothing more, and the server cuts the text at 20,000 characters.
private const val MOST_ROWS = 100
private const val DECIMALS = 4

class PageText(val name: String, val text: String)

class PageWriter {
    private val lines = StringBuilder()

    val text get() = lines.toString()

    fun line(text: String) {
        if (text.isNotBlank()) lines.append(text.trim()).append('\n')
    }

    // Left out when it is empty, as every part is.
    fun fact(label: String, value: Any?) {
        val shown = when (value) {
            null -> ""
            is Double -> BigDecimal(value).setScale(DECIMALS, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
            else -> value.toString().trim()
        }
        if (shown.isNotEmpty()) line("$label:${if ('\n' in shown) "\n" else " "}$shown")
    }

    fun list(label: String, rows: List<String>) {
        val shown = rows.filter { it.isNotBlank() }
        if (shown.isEmpty()) return
        line("$label:")
        shown.take(MOST_ROWS).forEach { line("- $it") }
        if (shown.size > MOST_ROWS) line("- and ${shown.size - MOST_ROWS} more")
    }
}

// The page, and what is open on it after a comma: "Finance, Portfolio".
fun pageText(page: String, open: String? = null, write: PageWriter.() -> Unit = {}) =
    PageText(listOfNotNull(page, open?.ifBlank { null }).joinToString(", "), PageWriter().apply(write).text)

// The last text each place of the history told, by its key. It is made only when a chat asks.
class OpenPages {
    private val told = mutableMapOf<String, () -> PageText>()

    fun tell(place: String, text: () -> PageText) {
        told[place] = text
    }

    fun of(place: Place): PageText? = told[place.key]?.invoke()

    fun keep(places: Set<String>) {
        told.keys.retainAll(places)
    }
}

val LocalTellPage = staticCompositionLocalOf<(() -> PageText) -> Unit> { {} }

// One at a time on a page: the last one drawn counts.
@Composable
fun TellPage(text: () -> PageText) {
    val tell = LocalTellPage.current
    SideEffect { tell(text) }
}

// The page you were on before the shown chat. The list of chats and other chats are only the way to it.
fun pageBefore(history: History): Place? =
    history.places.lastOrNull { !overChat(it.route) && it.tab != Tab.Sessions && it.route != ORIGIN_ROUTE }

// A page that has not told anything since the app started is known by its name.
fun pageLabel(place: Place): String =
    (MENU + TOOLS).flatMap { it.pages }.firstOrNull { it.route == place.route }?.label ?: place.tab?.label ?: "A page"

// What the phone sends back, none when it does not show the chat that asks. `shown` is the chat on the screen.
fun openPageResult(m: ServerMessage.LookAtPage, shown: String?, page: () -> PageText): String? {
    if (shown != m.chat) return null
    val p = page()
    return lookAtPageResultCmd(m.id, p.name, p.text, "the phone sends none".takeIf { m.picture })
}
