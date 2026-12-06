package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.suggestions
import org.junit.Assert.assertEquals
import org.junit.Test

class SuggestionsTest {
    private fun shown(solutions: String?, draft: String?) = suggestions(solutions, draft).map { it.label to it.draft }

    @Test fun readsUpToThreeSolutionsAndSkipsOnesWithoutADraft() {
        val json = """[{"label":"Say yes","draft":"Yes, Thursday works"},{"label":"Ask","draft":" "},""" +
            """{"draft":"Send the numbers first"},{"label":"Hand over","draft":"Over to Bo"},""" +
            """{"label":"Fourth","draft":"x"}]"""
        assertEquals(
            listOf(
                "Say yes" to "Yes, Thursday works",
                "Send the numbers first" to "Send the numbers first",
                "Hand over" to "Over to Bo"
            ),
            shown(json, "ignored")
        )
    }

    @Test fun fallsBackToTheDraftAsReply() {
        assertEquals(listOf("Reply" to "Sure"), shown(null, " Sure "))
        assertEquals(listOf("Reply" to "Sure"), shown("not json", "Sure"))
        assertEquals(listOf("Reply" to "Sure"), shown("[]", "Sure"))
        assertEquals(emptyList<Pair<String, String>>(), shown(null, null))
    }
}
