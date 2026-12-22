package no.pradhan.agentview.nativeapp.codex.tasks

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// The estimate in a title and the rule, the note and the steps in a text (TaskText.kt).
class TaskTextTest {
    @Test fun anEstimateIsReadAndTakenOutOfTheTitle() {
        assertEquals(120, estimateOf("Plan the talk ~2h"))
        assertEquals(90, estimateOf("Plan ~1h30 the talk"))
        assertEquals(30, estimateOf("Plan the talk ~30m"))
        assertNull(estimateOf("Plan the talk"))
        assertEquals("Plan the talk", withoutEstimate("Plan the talk ~2h"))
        assertEquals("Plan the talk", withoutEstimate("Plan ~1h30 the talk"))
        assertEquals("~2h", withoutEstimate("~2h"))
    }

    @Test fun anEstimateIsSetChangedAndCleared() {
        assertEquals("Plan ~30m", withEstimate("Plan", 30))
        assertEquals("Plan ~1h30", withEstimate("Plan ~2h", 90))
        assertEquals("Plan", withEstimate("Plan ~2h", null))
    }

    @Test fun anEditOfTheTitleKeepsTheEstimate() {
        val edit = titleEdit("Plan the talk ~2h")
        assertEquals("Plan the talk", edit.text)
        assertEquals("Plan the show ~2h", edit.copy(text = "Plan the show").title)
        assertEquals("Plan the show ~1h", edit.copy(text = "Plan the show ~1h").title)
        assertEquals("", edit.copy(text = " ").title)
    }

    @Test fun theFieldKeepsWhatIsTypedUntilTheTitleChangesElsewhere() {
        val edit = titleEdit("Plan ~2h").copy(text = "Plan the ")
        assertEquals(edit, edit.follow(edit.title))
        assertEquals("Pay rent", edit.follow("Pay rent ~15m").text)
    }

    @Test fun theNoteLeavesOutWhatThePageShowsElsewhere() {
        val text = "Repeats: every month 09:00\nPay by card\n- [ ] Book\n- [x] Pay\nMaybe done: paid"
        assertEquals("Pay by card", noteOf(text))
        assertEquals("", noteOf("- [ ] Book"))
        assertEquals("", noteOf(""))
    }

    @Test fun anEditOfTheNoteKeepsTheRule() {
        val text = "Repeats: every month 09:00\nPay by card"
        assertEquals("Pay by card", textToEdit(text))
        assertEquals("Repeats: every month 09:00\nPay cash", editedText(text, "Pay cash"))
        assertEquals("Repeats: every month 09:00", editedText(text, ""))
        assertEquals("Pay cash", editedText("Pay by card", "Pay cash"))
    }

    @Test fun aRuleIsReadInWords() {
        assertEquals("Every month", repeatWords("Repeats: every month 09:00"))
        assertEquals("Every Monday", repeatWords("Repeats: every monday 09:00"))
    }

    @Test fun aNoteKeepsItsLinesAndNamesItsLinks() {
        assertEquals("One  \nTwo", noteMarkdown("One\nTwo"))
        val url = "https://docs.example.com/plan"
        assertEquals("See [docs.example.com/plan](<$url>)", noteMarkdown("See $url"))
        assertEquals("See [the plan]($url)", noteMarkdown("See [the plan]($url)"))
    }
}
