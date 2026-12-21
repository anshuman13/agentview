package no.pradhan.agentview.nativeapp.codex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId

// CodexLogic.kt: what the task editor sheet works out. NOW is Saturday 7 November 2026, 10:30 UTC.
class EditorLogicTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    @Test fun onlyAnOpenTaskPastItsDueIsLate() {
        assertTrue(isLate(item("a", at = NOW - 1), NOW))
        assertFalse(isLate(item("a", "done", NOW - 1), NOW))
        assertFalse(isLate(item("a"), NOW))
    }

    @Test fun editorPatchKeepsOnlyWhatChanged() {
        val row = item("a", "open", null, WORK, "text" to "notes")
        assertEquals(emptyMap<String, Any?>(), editorPatch(row, " task a ", "notes"))
        assertEquals(emptyMap<String, Any?>(), editorPatch(row, "  ", "notes"))
        assertEquals(mapOf("title" to "new"), editorPatch(row, " new ", "notes"))
        assertEquals(mapOf("text" to null), editorPatch(row, "task a", "  "))
        assertEquals(mapOf("text" to "more"), editorPatch(row, "task a", "more\n"))
    }

    @Test fun tagsAreCleanedAddedOnceAndRemoved() {
        assertEquals("q4-plan", cleanTag("  #Q4-Plan! "))
        assertEquals(mapOf("tags" to "home q4"), addTagPatch("home", "#Q4"))
        assertEquals(mapOf("tags" to "home"), addTagPatch("home", "home"))
        assertNull(addTagPatch("home", " #! "))
        assertEquals(mapOf("tags" to "work"), removeTagPatch("home work", "home"))
        assertEquals(mapOf("tags" to null), removeTagPatch("home", "home"))
    }
}
