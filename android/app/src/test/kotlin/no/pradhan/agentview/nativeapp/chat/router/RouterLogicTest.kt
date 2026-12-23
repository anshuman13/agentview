package no.pradhan.agentview.nativeapp.chat.router

import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val OPUS = "anthropic/claude-opus-5.6"

class RouterLogicTest {
    private fun paid(id: String, pricing: String = """{"prompt":"0.000004","completion":"0.00002"}""") =
        protocolJson.decodeFromString<RouterModel>("""{"id":"$id","billing":"paid","tools":true,"pricing":$pricing}""")

    private val models = listOf(
        paid("openai/gpt-6"),
        paid(OPUS),
        paid("$OPUS:batch"),
        paid("anthropic/claude-sonnet-5.6"),
        RouterModel("qwen/qwen4-coder:free", "free"),
        RouterModel("qwen/old:free"),
        paid("small-lab/thing-1")
    )

    @Test fun aModelHasAReadableName() {
        val names = mapOf(
            OPUS to "Claude Opus 5.6",
            "openai/gpt-6" to "GPT-6",
            "openai/gpt-4o-mini" to "GPT-4o Mini",
            "openai/gpt-oss-120b" to "GPT OSS 120B",
            "openai/o4-mini" to "o4 Mini",
            "google/gemini-3.5-pro" to "Gemini 3.5 Pro",
            "mistralai/devstral-3" to "Devstral 3",
            "qwen/qwen4-coder:free" to "Qwen4 Coder",
            "$OPUS:beta" to "Claude Opus 5.6 (beta)"
        )
        assertEquals(names, names.mapValues { modelName(it.key) })
    }

    @Test fun aRowSaysTheMakerAndThePrice() {
        assertEquals("Anthropic · paid", modelLine(paid(OPUS), false))
        assertEquals("Qwen · free", modelLine(models[4], false))
        assertEquals("Small Lab · price not known", modelLine(RouterModel("small-lab/thing-1"), false))
        assertEquals("Made for delayed jobs, pick another", modelLine(paid("$OPUS:batch"), true))
        assertEquals("Anthropic · paid", modelLine(paid("$OPUS:batch"), false))
    }

    @Test fun batchModelsShowOnlyWhenAskedFor() {
        assertFalse(listed(models).any { isBatch(it.id) })
        assertEquals(listOf(OPUS), searched(models, "opus").map { it.id })
        assertEquals(listOf("$OPUS:batch"), searched(models, "opus batch").map { it.id })
        assertFalse(popular(models, emptySet()).any { isBatch(it.id) })
    }

    @Test fun aFreeModelWithoutACheckedPriceIsNotListed() {
        assertFalse(listed(models).any { it.id == "qwen/old:free" })
        assertEquals(emptyList<RouterModel>(), searched(models, "new/thing:free"))
    }

    @Test fun aWholeIdThatIsNotListedHasAnUnknownPrice() {
        val typed = searched(models, " new-lab/model-1 ").single()
        assertEquals(RouterModel("new-lab/model-1"), typed)
        assertTrue(asksFirst(typed))
        assertEquals("manual:new-lab/model-1", routeOf(typed))
    }

    @Test fun popularHasTheFirstModelOfEachKnownMaker() {
        assertEquals(listOf(OPUS, "openai/gpt-6"), popular(models, emptySet()).map { it.id })
        assertEquals(listOf("openai/gpt-6"), popular(models, setOf(OPUS)).map { it.id })
    }

    @Test fun thePriceIsForAMillionTokens() {
        val line = "$4 for a million tokens in, $20 out, billed by OpenRouter to your key."
        assertEquals(line, priceText(paid(OPUS)))
        assertEquals("$4 in, $20 out", shortPrice(paid(OPUS)))
        val more = """{"prompt":"0.00000025","completion":"0.0000005","request":"0.01","overrides":[{"prompt":"1"}]}"""
        assertEquals(
            "$0.25 for a million tokens in, $0.50 out, billed by OpenRouter to your key. " +
                "Each request costs $0.01 more. Long prompts cost more.",
            priceText(paid(OPUS, more))
        )
    }

    @Test fun aPriceThatIsNotSureSaysSo() {
        val unknown = "Price not known, it may cost money"
        assertEquals(unknown, priceText(RouterModel("new-lab/model-1")))
        assertEquals(unknown, priceText(paid(OPUS, """{"prompt":"-1"}""")))
        assertEquals("Not known", shortPrice(paid(OPUS, "{}")))
        assertEquals("Free", shortPrice(models[4]))
    }

    @Test fun contextIsShort() {
        assertEquals(
            listOf("1M", "1.5M", "200k", "512", "Not known"),
            listOf(1_048_576, 1_500_000, 200_000, 512, null).map(::contextText)
        )
    }

    @Test fun aRouteHoldsTheConsentAndTheId() {
        assertEquals("paid:$OPUS", routeOf(paid(OPUS)))
        assertEquals("free:qwen/qwen4-coder:free", routeOf(models[4]))
        for (m in models) assertEquals(m.id, idOf(routeOf(m)))
        assertEquals("qwen/qwen4-coder:free", idOf("qwen/qwen4-coder:free"))
    }
}
