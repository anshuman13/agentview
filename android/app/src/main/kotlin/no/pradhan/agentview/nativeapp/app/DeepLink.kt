package no.pradhan.agentview.nativeapp.app

import java.net.URI
import java.net.URLDecoder

data class DeepLink(val view: String? = null, val page: String? = null, val chat: String? = null, val session: String? = null, val action: String? = null, val slug: String? = null, val codexRoute: String? = null, val term: String? = null, val symbol: String? = null, val watch: Boolean = false)

val PAGE_IDS = listOf("sketches", "travel", "finance", "usage", "deploy", "mcp", "settings")

fun parseDeepLink(uri: String?): DeepLink? {
    val query = uri?.let { runCatching { URI(it).rawQuery }.getOrNull() } ?: return null
    val params = query.split('&').filter { it.isNotEmpty() }.associate {
        val k = it.substringBefore('=')
        k to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8")
    }
    fun get(k: String) = params[k]?.takeIf { it.isNotEmpty() }
    val page = get("page")?.takeIf { it in PAGE_IDS }
    val finance = page == "finance"
    val watch = finance && get("view") == "watchlist"
    val link = DeepLink(
        get("view").takeIf { !watch }, page, get("chat"), get("session"), get("action")?.takeIf { it == Shortcut.NEW_CHAT || it == Shortcut.ADD_TASK }, get("slug"),
        symbol = get("symbol")?.takeIf { finance }?.uppercase(), watch = watch,
    )
    return link.takeIf { it != DeepLink() }
}
