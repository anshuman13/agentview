package no.pradhan.agentview.nativeapp.workspace

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.net.protocolJson

// Web ops/Findings.tsx prompts.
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

private fun failureOf(f: Finding) = f.failure?.takeIf { it.isNotEmpty() }?.let { " ($it)" } ?: ""

fun findingFixPrompt(f: Finding) = "Fix this review finding in ${f.file}:${f.line}: ${f.summary}${failureOf(f)}"

fun findingsFixPrompt(findings: List<Finding>) =
    (
        listOf("Fix these ${findings.size} review findings:") +
            findings.mapIndexed { i, f -> "${i + 1}. ${f.file}:${f.line}: ${f.summary}${failureOf(f)}" } +
            "Fix each one, and skip any you find is not a real problem."
        ).joinToString("\n")

// The 0-based line index a finding scrolls the file to: its line, or the last one past the end; null for no line.
fun findingScroll(
    line: Int,
    lineCount: Int
): Int? = if (line <= 0 || lineCount <= 0) null else minOf(line, lineCount) - 1

fun dismissBody(target: String, f: Finding) = buildJsonObject {
    put(
        "target",
        target
    )
    put("key", findingKey(f))
}.toString()
