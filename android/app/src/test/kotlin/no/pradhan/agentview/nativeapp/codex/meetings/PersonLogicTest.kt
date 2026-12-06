package no.pradhan.agentview.nativeapp.codex.meetings

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.item
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PersonLogicTest {
    private fun meeting(id: String, people: String, decisions: String? = null) =
        Row(
            "meetings",
            id,
            WORK,
            f = SYNCED_FIELDS.getValue("meetings").associateWith { JsonNull as JsonElement } +
                ("title" to JsonPrimitive(id)) + ("starts_at" to JsonPrimitive(1000L)) +
                ("people" to JsonPrimitive(people)) +
                ("decisions" to (decisions?.let { JsonPrimitive(it) } ?: JsonNull))
        )

    @Test fun personEmailUsesTheNameOrAMatchingAddress() {
        val mine = listOf(meeting("a", "[\"Kim Lee\",\"kim.lee@x.no\",\"bo@x.no\"]"))
        assertEquals("kim@x.no", personEmail(" kim@x.no ", mine))
        assertEquals("kim.lee@x.no", personEmail("Kim Lee", mine))
        assertNull(personEmail("Ann", mine))
    }

    @Test fun personTasksKeepsOpenLiveTasksNamingThePerson() {
        val rows = listOf(
            item("1", "open", null, WORK, "title" to "ask Kim about rollout"),
            item("2", "done", null, WORK, "title" to "Kim review"),
            item("3", "open", null, WORK, "title" to "other", "people" to "Kim"),
            item("4", "open", null, WORK, "title" to "ship it"),
        )
        assertEquals(listOf("1", "3"), personTasks(rows, "Kim").map { it.id })
    }

    @Test fun decisionPeopleAreUniqueAndSorted() {
        val log =
            decisionLog(listOf(meeting("a", "[\"bo\",\"Ann\"]", "[\"x\"]"), meeting("b", "[\"BO\",\"cy\"]", "[\"y\"]")))
        assertEquals(3, decisionPeople(log).size)
        assertEquals(listOf("ann", "bo", "cy"), decisionPeople(log).map { it.lowercase() })
    }

    @Test fun pastPageFoldsToTodayAndCutsToShown() {
        val r = { id: String -> meeting(id, "[]") }
        val groups =
            listOf(
                MeetingGroup("Today", listOf(r("t1"), r("t2"))),
                MeetingGroup("Mon", listOf(r("m1"), r("m2"), r("m3"))),
                MeetingGroup("Sun", listOf(r("s1")))
            )
        val folded = pastPage(groups, folded = true, shown = 50)
        assertEquals(listOf("Today"), folded.groups.map { it.label })
        assertEquals(4, folded.older)
        assertEquals(2, folded.total)
        val open = pastPage(groups, folded = false, shown = 3)
        assertEquals(listOf("Today" to 2, "Mon" to 1), open.groups.map { it.label to it.rows.size })
        assertEquals(6, open.total)
    }
}
