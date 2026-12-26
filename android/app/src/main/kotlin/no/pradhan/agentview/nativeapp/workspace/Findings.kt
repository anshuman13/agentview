package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.net.protocolJson

// The prompts of the Findings page.
const val REVIEW_LOCAL = "/code-review"
const val DRAFT_PROMPT = "Propose a commit subject for the staged changes in this repo. Read them with " +
    "`git diff --cached`. Reply with one imperative subject line under 50 characters, no trailing period, no body " +
    "and nothing else."

fun reviewPrPrompt(number: Int) = "/code-review $number"

fun parseFindings(body: String): ReviewFindings? = if (body.isBlank() || body.trim() == "null") {
    null
} else {
    protocolJson.decodeFromString(
        ReviewFindings.serializer(),
        body
    )
}

private const val KEY_SUMMARY_LENGTH = 60

fun findingKey(f: Finding) = "${f.file}:${f.line}:${f.summary.take(KEY_SUMMARY_LENGTH)}"

fun findingScroll(
    line: Int,
    lineCount: Int
): Int? = if (line <= 0 || lineCount <= 0) null else minOf(line, lineCount) - 1

fun findingBody(target: String, f: Finding?) = buildJsonObject {
    put("target", target)
    if (f != null) put("key", findingKey(f))
}.toString()
