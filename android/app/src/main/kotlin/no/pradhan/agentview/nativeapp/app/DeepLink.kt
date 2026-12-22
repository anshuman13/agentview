package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.finance.FINANCE_VIEWS
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

data class DeepLink(
    val view: String? = null,
    val page: String? = null,
    val chat: String? = null,
    val session: String? = null,
    val action: String? = null,
    val slug: String? = null,
    val codexRoute: String? = null,
    val term: String? = null,
    val symbol: String? = null,
    val financeView: String? = null,
    // A sketch's path, from a chat only: no link from outside sets it.
    val sketch: String? = null,
    // Tapped outside the app: Back from its chat goes to Sessions.
    val outside: Boolean = false
)

fun sketchLink(path: String) = DeepLink(page = "sketches", sketch = path)

// The view of a link that opens the design of the chat's build.
const val DESIGN_VIEW = "design"

fun designLink(chat: String) = "agentview://open?view=$DESIGN_VIEW&chat=${URLEncoder.encode(chat, "UTF-8")}"

val PAGE_IDS = listOf("sketches", "travel", "finance", "usage", "deploy", "mcp", "settings", "memory")

fun parseDeepLink(uri: String?): DeepLink? {
    val query = uri?.let { runCatching { URI(it).rawQuery }.getOrNull() } ?: return null
    val params = query.split('&').filter { it.isNotEmpty() }.associate {
        val k = it.substringBefore('=')
        k to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8")
    }
    fun get(k: String) = params[k]?.takeIf { it.isNotEmpty() }
    val page = get("page")?.takeIf { it in PAGE_IDS }
    val finance = page == "finance"
    val financeView = get("view")?.takeIf { finance && it in FINANCE_VIEWS }
    val link = DeepLink(
        get("view").takeIf {
            !finance
        },
        page,
        get("chat"),
        get("session"),
        get("action")?.takeIf {
            it == Shortcut.NEW_CHAT || it == Shortcut.ADD_TASK
        },
        get("slug"),
        symbol = get("symbol")?.takeIf { finance }?.uppercase(),
        financeView = financeView,
    )
    return link.takeIf { it != DeepLink() }
}
