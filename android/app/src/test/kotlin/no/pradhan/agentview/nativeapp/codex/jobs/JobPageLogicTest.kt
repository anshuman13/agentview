package no.pradhan.agentview.nativeapp.codex.jobs

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import org.junit.Assert.assertEquals
import org.junit.Test

class JobPageLogicTest {
    private fun job(vararg f: Pair<String, String>) = Row(
        "jobs",
        "j",
        WORK,
        f = f.associate { it.first to JsonPrimitive(it.second) }
    )

    @Test fun fieldsDependOnRepoAndProvider() {
        assertEquals(JobFields(provider = false, account = true, quiet = true, tools = true), jobFields(job()))
        assertEquals(
            JobFields(provider = true, account = true, quiet = false, tools = false),
            jobFields(job("repo" to "/r/app"))
        )
        assertEquals(
            JobFields(provider = true, account = false, quiet = false, tools = false),
            jobFields(job("repo" to "/r/app", "provider" to "codex"))
        )
    }

    @Test fun accountAndToolsLines() {
        assertEquals("Auto, Account 2", accountLine(job()))
        assertEquals("Auto", accountLine(job("repo" to "/r/app")))
        assertEquals("Account 1", accountLine(job("account" to "main")))
        assertEquals("None", toolsLine(job("tools" to " "), emptyList()))
        assertEquals("Chrome, linear", toolsLine(job("tools" to "browser,mcp__linear__*"), listOf("linear")))
    }

    @Test fun footnotesOnlyForCodingJobs() {
        assertEquals(emptyList<String>(), jobFootnotes(job()))
        assertEquals(
            listOf("Runs in a new worktree of app on the hub's Mac. Nothing is pushed until you approve it."),
            jobFootnotes(job("repo" to "/r/app/"))
        )
        val codex = jobFootnotes(job("repo" to "/r/app", "provider" to "codex"))
        assertEquals(
            "Runs in a new worktree of app on the hub's Mac on Codex. Nothing is pushed until you approve it.",
            codex[0]
        )
        assertEquals(2, codex.size)
    }
}
