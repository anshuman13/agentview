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
}
