package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.split
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class IdeasLogicTest {
    private fun t(id: String, title: String, at: Long?) = Row(
        "items",
        id,
        "work",
        f = buildMap {
            put("title", JsonPrimitive(title))
            put("status", JsonPrimitive("open"))
            at?.let { put("at", JsonPrimitive(it)) }
        }
    )

    @Test fun picksTasksAnAgentCouldTakeOnSoonestFirst() {
        assertTrue(canDelegate("Draft the Q3 memo"))
        assertFalse(canDelegate("Dentist"))
        val got =
            pickIdeas(
                listOf(
                    t("a", "Review PR", null),
                    t("b", "Call mum", 1),
                    t("c", "Research venues", 5),
                    t("d", "Write notes", 2),
                    t("e", "Fix bug", 3)
                ),
                setOf("work:e")
            )
        assertEquals(listOf("d", "c", "a"), got.map { it.id })
        assertEquals("I can help: draft the memo", ideaTitle("Draft the memo"))
    }

    @Test fun picksTextOnlyTasksByShownTitle() {
        fun u(id: String, text: String) = Row(
            "items",
            id,
            "work",
            f = mapOf("text" to JsonPrimitive(text), "status" to JsonPrimitive("open"))
        )
        assertEquals(
            listOf("a"),
            pickIdeas(listOf(u("a", "Draft the Q3 memo"), u("b", "Dentist")), emptySet()).map { it.id }
        )
    }

    @Test fun showsIdeasUnlessOverdueOrDatedToday() {
        fun split(overdue: List<Row> = emptyList(), today: List<Row> = emptyList()) = Split(
            overdue,
            today,
            emptyList(),
            emptyList(),
            emptyList(),
            emptyList()
        )
        assertTrue(ideasShown(split(today = listOf(t("a", "Draft the Q3 memo", null)))))
        assertFalse(ideasShown(split(today = listOf(t("a", "Draft the Q3 memo", null), t("b", "Call mum", 1)))))
        assertFalse(ideasShown(split(overdue = listOf(t("c", "Fix bug", 1)))))
    }
}
