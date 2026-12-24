package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.name
import no.pradhan.agentview.nativeapp.net.ChatRun
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class SaidTest {
    @Serializable
    private data class Expected(val run: String, val about: String, val title: String)

    @Serializable
    private data class Case(
        val name: String,
        val id: String,
        val text: String,
        val builds: List<ChatRun>,
        val expected: Expected?
    )

    // The desktop reads the same list, and also shows the detail, which the phone leaves to the page.
    @Test fun aLineOfABuildIsKnownByItsId() {
        val json = Json { ignoreUnknownKeys = true }
        for (case in json.decodeFromString<List<Case>>(File("../../shared/fixtures/build-lines.json").readText())) {
            val got = said(case.id, case.text, case.builds)
            assertEquals(case.name, case.expected, got?.let { Expected(it.run, it.about, it.title) })
        }
    }

    @Test fun aPlanThatIsReadyIsNamedByItsSlug() =
        assertEquals(
            Said("refunds", PLAN_READY, "The plan is ready", 1700),
            said("refunds:plan:1700", "The plan is ready", emptyList())
        )

    @Test fun aLineOpensItsPartOrTask() {
        fun opened(about: String) = openedBy(Said("r1", about, "", 0))
        assertEquals(listOf(Opened(Body.Part, "staff-list")), opened("part-staff-list"))
        assertEquals(listOf(Opened(Body.Task, "9")), opened("task-9"))
        assertEquals(emptyList<Opened>(), opened("end"))
    }
}
