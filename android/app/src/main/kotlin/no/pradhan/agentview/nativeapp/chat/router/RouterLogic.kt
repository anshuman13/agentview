package no.pradhan.agentview.nativeapp.chat.router

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.math.BigDecimal
import java.math.RoundingMode

// OpenRouter's settings and catalogue (shared/workspace/openrouter.ts), and how the phone names and lists its models.

// billing: free, paid, or unknown when the price is not sure. pricing holds dollars for one token as text.
@Serializable
data class RouterModel(
    val id: String,
    val billing: String = UNKNOWN,
    val tools: Boolean = false,
    val context: Int? = null,
    val pricing: JsonObject = JsonObject(emptyMap())
)

@Serializable
data class RouterCatalog(val stale: Boolean = true, val models: List<RouterModel> = emptyList())

@Serializable
data class RouterChoice(val id: String, val billing: String = "")

@Serializable
data class RouterView(
    val hasKey: Boolean = false,
    val favorites: List<String> = emptyList(),
    val selection: RouterChoice? = null,
    val catalog: RouterCatalog = RouterCatalog()
)

private const val UNKNOWN = "unknown"
private const val MANUAL = "manual"
private const val BATCH = "batch"
private const val POPULAR = 5
private const val ID_LIMIT = 200
private val MODEL_ID = Regex("""[\w~.-]+/[\w.-]+(?::[\w.-]+)*""")

// The makers most people know, whose newest models are under Popular.
private val MAKERS = linkedMapOf(
    "anthropic" to "Anthropic",
    "openai" to "OpenAI",
    "google" to "Google",
    "x-ai" to "xAI",
    "deepseek" to "DeepSeek",
    "mistralai" to "Mistral",
    "qwen" to "Qwen",
    "meta-llama" to "Meta",
    "moonshotai" to "Moonshot",
    "z-ai" to "Z.ai"
)

private val WORDS = mapOf("gpt" to "GPT", "oss" to "OSS", "vl" to "VL", "ai" to "AI", "glm" to "GLM", "r1" to "R1")
private val VERSION = Regex("""\d+(?:\.\d+)?o?""")
private val SIZE = Regex("""\d+[bkm]""")
private val O_SERIES = Regex("""o\d+""")

private fun makerKey(id: String) = id.substringBefore('/').trimStart('~')

fun makerName(id: String): String =
    makerKey(id).let { MAKERS[it] ?: it.split('-', '_').joinToString(" ") { w -> w.capital() } }

private fun String.capital() = replaceFirstChar { it.uppercase() }

private fun word(raw: String): String {
    val w = raw.lowercase()
    return when {
        w in WORDS -> WORDS.getValue(w)
        O_SERIES.matches(w) -> w
        SIZE.matches(w) -> w.uppercase()
        else -> raw.capital()
    }
}

// "openai/gpt-6" as "GPT-6", "qwen/qwen4-coder:free" as "Qwen4 Coder". Another variant stays after the name, "(beta)".
fun modelName(id: String): String {
    val parts = id.substringAfter('/').split(':')
    val words = parts.first().split('-', '_').filter { it.isNotEmpty() }.map(::word)
    val name = words.reduceIndexedOrNull { i, line, w ->
        if (words[i - 1] == "GPT" && VERSION.matches(w)) "$line-$w" else "$line $w"
    } ?: id
    val variant = parts.drop(1).filter { it != "free" }.joinToString(" ")
    return if (variant.isEmpty()) name else "$name ($variant)"
}

fun isBatch(id: String) = id.substringAfter(':', "").split(':').any { it == BATCH }

// The muted line of a row. A model for delayed jobs that is already the default says so there.
fun modelLine(model: RouterModel, current: Boolean): String = when {
    current && isBatch(model.id) -> "Made for delayed jobs, pick another"
    model.billing == UNKNOWN -> "${makerName(model.id)} · price not known"
    else -> "${makerName(model.id)} · ${model.billing}"
}

// The server refuses a free id whose price it could not check.
private fun refused(m: RouterModel) = m.billing == UNKNOWN && (m.id.endsWith(":free") || m.id == "openrouter/free")

fun listed(models: List<RouterModel>): List<RouterModel> = models.filter { !isBatch(it.id) && !refused(it) }

fun modelOf(models: List<RouterModel>, id: String): RouterModel =
    models.firstOrNull { it.id == id } ?: RouterModel(id)

// Every word of the query is in the name, maker or id. Batch models show only when the query names them, and a whole
// id that the catalogue does not have is offered with an unknown price.
fun searched(models: List<RouterModel>, query: String): List<RouterModel> {
    val text = query.trim()
    val words = text.lowercase().split(' ').filter { it.isNotEmpty() }
    val from = if (BATCH in text.lowercase()) models.filter { !refused(it) } else listed(models)
    val found = from.filter { m ->
        val said = "${modelName(m.id)} ${makerName(m.id)} ${m.id}".lowercase()
        words.all { it in said }
    }
    val typed = RouterModel(text).takeIf { t ->
        MODEL_ID.matches(text) && text.length <= ID_LIMIT && !refused(t) && models.none { it.id == text }
    }
    return listOfNotNull(typed) + found
}

// The newest model of each well-known maker, at most five. The catalogue has its newest models first.
fun popular(models: List<RouterModel>, shown: Set<String>): List<RouterModel> {
    val plain = models.filter { ':' !in it.id && it.billing != UNKNOWN }
    return MAKERS.keys.mapNotNull { maker -> plain.firstOrNull { makerKey(it.id) == maker } }
        .filter { it.id !in shown }
        .take(POPULAR)
}

private const val MILLION = 1_000_000L
private const val THOUSAND = 1_000
private const val PRICE_DIGITS = 4
private const val CENTS = 2

private fun JsonElement?.dollars(): BigDecimal? = (this as? JsonPrimitive)?.contentOrNull?.toBigDecimalOrNull()

// Rounded up, so a price never reads as less than it is.
private fun money(n: BigDecimal): String {
    val rounded = n.setScale(PRICE_DIGITS, RoundingMode.CEILING).stripTrailingZeros()
    val digits = if (rounded.scale() in 1..CENTS) CENTS else maxOf(rounded.scale(), 0)
    return "$" + rounded.setScale(digits).toPlainString()
}

private fun RouterModel.perMillion(kind: String): String? =
    pricing[kind].dollars()?.let { money(it * BigDecimal.valueOf(MILLION)) }

// What the sheet asks before a model that can cost money is used.
fun priceText(model: RouterModel): String {
    val input = model.perMillion("prompt")
    val output = model.perMillion("completion")
    if (model.billing != "paid" || input == null || output == null) return "Price not known, it may cost money"
    val request = model.pricing["request"].dollars()?.takeIf { it.signum() > 0 }
    val more = (model.pricing["overrides"] as? JsonArray)?.isNotEmpty() == true
    return listOfNotNull(
        "$input for a million tokens in, $output out, billed by OpenRouter to your key.",
        request?.let { "Each request costs ${money(it)} more." },
        "Long prompts cost more.".takeIf { more }
    ).joinToString(" ")
}

// The price as a fact of the model's sheet.
fun shortPrice(model: RouterModel): String {
    val input = model.perMillion("prompt")
    val output = model.perMillion("completion")
    return when {
        model.billing == "free" -> "Free"
        model.billing != "paid" || input == null || output == null -> "Not known"
        else -> "$input in, $output out"
    }
}

fun contextText(tokens: Int?): String = when {
    tokens == null -> "Not known"
    tokens >= MILLION -> "${BigDecimal(tokens).divide(BigDecimal(MILLION), 1, RoundingMode.DOWN).plain()}M"
    tokens >= THOUSAND -> "${tokens / THOUSAND}k"
    else -> "$tokens"
}

private fun BigDecimal.plain() = stripTrailingZeros().toPlainString()

fun asksFirst(model: RouterModel) = model.billing != "free"

// What the server takes as the user's consent to a price.
fun consentOf(model: RouterModel) = if (model.billing == UNKNOWN) MANUAL else model.billing

fun routeOf(model: RouterModel) = "${consentOf(model)}:${model.id}"

// The id of a chat's model, which is a route when it was just picked.
fun idOf(route: String): String =
    if (route.substringBefore(':', "") in setOf("free", "paid", MANUAL)) route.substringAfter(':') else route
