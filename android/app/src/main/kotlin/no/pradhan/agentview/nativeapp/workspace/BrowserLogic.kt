package no.pradhan.agentview.nativeapp.workspace

import androidx.compose.ui.unit.IntSize
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.net.protocolJson

// Dev servers of web BrowserPane ServersButton: localhost ports whose process runs in the chat's folder
// (/api/dev-servers).
@kotlinx.serialization.Serializable
data class DevServer(
    val port: Int,
    val pid: Int = 0,
    val name: String = "",
    val cwd: String = "",
    val startedAt: Long = 0
)

fun parseDevServers(body: String): List<DevServer> = protocolJson.decodeFromString(
    kotlinx.serialization.builtins.ListSerializer(DevServer.serializer()),
    body
)

fun devServerUrl(port: Int) = "http://localhost:$port"

fun devServerStarted(at: Long, now: Long) = if (at <= 0) {
    ""
} else {
    "Started " + no.pradhan.agentview.nativeapp.ui.agoShort(at, now, " ago").replace(Regex("^now$"), "just now")
}

// The streamed Chrome tab of web/src/workspace/BrowserPane.tsx, read only.
data class ChromeTab(val id: String, val title: String, val url: String)

sealed interface ChromeMsg {
    data class State(val state: String, val reason: String, val own: Boolean) : ChromeMsg
    data class Tabs(val tabs: List<ChromeTab>, val current: String?) : ChromeMsg
    data class Frame(val data: String, val w: Int, val h: Int) : ChromeMsg
    data class Editable(val on: Boolean) : ChromeMsg
    data class Picked(val el: PickedElement) : ChromeMsg
}

// shared/chat/elementPick.ts: an element picked in the browser, its chip label and the prompt text it adds.
data class PickedElement(
    val url: String,
    val tag: String,
    val selector: String,
    val text: String,
    val html: String,
    val shot: String = ""
)

private fun cutTo(s: String, n: Int) = if (s.length > n) s.take(n) + "…" else s

private const val CHIP_TEXT_MAX = 40
private const val PROMPT_TEXT_MAX = 200
private const val PROMPT_HTML_MAX = 1000
private const val KEY_CODE_ENTER = 13
private const val KEY_CODE_BACKSPACE = 8
private const val KBD_RESET_LENGTH = 200

fun elementChip(el: PickedElement) = "<${el.tag} /> ${cutTo(el.text, CHIP_TEXT_MAX)}".trim()

fun elementPrompt(el: PickedElement): String {
    val lines = listOfNotNull(
        "Element on ${el.url}",
        "Selector: `${el.selector}`",
        "Tag: <${el.tag}>",
        el.text.takeIf {
            it.isNotEmpty()
        }?.let { "Text: ${cutTo(it, PROMPT_TEXT_MAX)}" }
    )
    return lines.joinToString("\n") + "\nHTML:\n```html\n${cutTo(el.html, PROMPT_HTML_MAX)}\n```"
}

fun withElements(text: String, els: List<PickedElement>) = (listOf(text.trim()) + els.map(::elementPrompt)).filter {
    it.isNotEmpty()
}.joinToString("\n\n")

// The hidden field under the Browser frame holds one space, so a Backspace on it still shows up as a change.
const val KBD_SEED = " "

// What the phone keyboard changed in the hidden field, as messages for the page: Backspace and Enter as keys, the rest
// as text.
fun kbdInput(old: String, new: String): List<Pair<String, String>> {
    val same = old.commonPrefixWith(new).length
    val typed = new.substring(same).split("\n").flatMapIndexed { i, part ->
        listOfNotNull(("key" to "Enter").takeIf { i > 0 }, ("text" to part).takeIf { part.isNotEmpty() })
    }
    return List(old.length - same) { "key" to "Backspace" } + typed
}

fun parseChrome(text: String): ChromeMsg? = runCatching {
    val o = protocolJson.parseToJsonElement(text) as kotlinx.serialization.json.JsonObject
    fun str(
        k: String,
        from: kotlinx.serialization.json.JsonObject = o
    ) = (from[k] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf {
        it.isString
    }?.content
    when (str("t")) {
        "state" -> ChromeMsg.State(
            str("state") ?: "off",
            str("reason") ?: "",
            (o["own"] as? kotlinx.serialization.json.JsonPrimitive)?.content == "true"
        )
        "tabs" -> ChromeMsg.Tabs(
            (o["tabs"] as? kotlinx.serialization.json.JsonArray)?.mapNotNull { e ->
                (e as? kotlinx.serialization.json.JsonObject)?.let {
                    ChromeTab(str("id", it) ?: "", str("title", it) ?: "", str("url", it) ?: "")
                }
            } ?: emptyList(),
            str("current"),
        )
        "frame" -> str("data")?.let {
            ChromeMsg.Frame(
                it,
                (o["w"] as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull()?.toInt() ?: 0,
                (o["h"] as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull()?.toInt() ?: 0
            )
        }
        "editable" -> ChromeMsg.Editable((o["on"] as? kotlinx.serialization.json.JsonPrimitive)?.content == "true")
        "picked" -> (o["el"] as? kotlinx.serialization.json.JsonObject)?.let { e ->
            ChromeMsg.Picked(
                PickedElement(
                    str("url", e) ?: "",
                    str("tag", e) ?: "",
                    str("selector", e) ?: "",
                    str("text", e) ?: "",
                    str("html", e) ?: "",
                    str("shot", e) ?: ""
                )
            )
        }
        else -> null
    }
}.getOrNull()

val CHROME_REASONS = mapOf(
    "nofda" to "Needs Full Disk Access",
    "nochrome" to "Chrome is not running",
    "disabled" to "Remote debugging is off",
    "denied" to "Chrome refused the connection",
    "timeout" to "Chrome did not answer",
    "closed" to "Connection to Chrome closed",
    "server" to "Server not reachable",
)

// The page message of one phone keyboard change; Enter and Backspace carry the key code Chrome expects.
fun kbdMessage(t: String, value: String): JsonObject = buildJsonObject {
    put("t", t)
    put(if (t == "key") "key" else "text", value)
    when (value) {
        "Enter" -> put("keyCode", KEY_CODE_ENTER)
        "Backspace" -> put("keyCode", KEY_CODE_BACKSPACE)
    }
}

// The hidden field starts over at the seed once it is empty, took a line break or grew long.
fun kbdReset(text: String) = text.isEmpty() || '\n' in text || text.length > KBD_RESET_LENGTH

// A point on the shown frame in the page's own coordinates.
fun pagePoint(
    x: Float,
    y: Float,
    view: IntSize,
    page: IntSize
) = (x / view.width * page.width) to (y / view.height * page.height)

fun touchMessage(type: String, x: Float, y: Float, view: IntSize, page: IntSize): JsonObject = pagePoint(
    x,
    y,
    view,
    page
).let { (px, py) ->
    buildJsonObject {
        put("t", "touch")
        put("type", type)
        put("x", px)
        put("y", py)
    }
}

fun pickAtMessage(x: Float, y: Float, view: IntSize, page: IntSize): JsonObject = pagePoint(
    x,
    y,
    view,
    page
).let { (px, py) ->
    buildJsonObject {
        put("t", "pickAt")
        put("x", px)
        put("y", py)
    }
}

fun pickMessage(on: Boolean): JsonObject = buildJsonObject {
    put("t", "pick")
    put("on", on)
}

fun chromeMessage(t: String, extra: Map<String, String> = emptyMap()): JsonObject = buildJsonObject {
    put("t", t)
    extra.forEach { (k, v) -> put(k, v) }
}

fun currentTab(tabs: ChromeMsg.Tabs) = tabs.tabs.firstOrNull { it.id == tabs.current }

fun tabTitle(t: ChromeTab) = t.title.ifEmpty { t.url }

// The empty states of the Browser page: why Chrome is off, and what the setup button says (none when the server is
// gone).
fun chromeOffText(
    s: ChromeMsg.State
) = if (s.own && s.reason == "nochrome") "Chrome is not running" else CHROME_REASONS[s.reason] ?: s.reason

fun chromeSetupLabel(reason: String) = when (reason) {
    "server" -> null
    "nofda" -> "Open Full Disk Access settings"
    else -> "Connect Chrome"
}

fun noFrameText(hasTabs: Boolean) = if (hasTabs) "Waiting for the tab to draw" else "No tab open in Chrome"
