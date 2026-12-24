package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.net.KeyValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class BoardPlaceTest {
    private val kept = object : KeyValue {
        val map = mutableMapOf<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String?) {
            if (value == null) map.remove(key) else map[key] = value
        }
    }

    private fun card(id: String, board: String, project: String?) = Row(
        "items",
        id,
        "work",
        updatedAt = 1,
        f = listOfNotNull("status" to CARD, "board" to board, project?.let { "group_name" to it })
            .associate { (k, v) -> k to JsonPrimitive(v) }
    )

    private val rows = listOf(card("a", "planned", "Till"), card("b", "planned", "Shop"), card("c", "ideas", null))

    private fun BoardPlace.ids(items: List<Row>) = rows(items).columns.getValue(tab).map { it.id }

    @Test fun projectAndTabAreRememberedOnThisPhone() {
        BoardPlace(kept).apply {
            open(Column.Backlog)
            filter("Till")
        }
        assertEquals(listOf("a"), BoardPlace(kept).ids(rows))
    }

    @Test fun aProjectThatIsGoneShowsAll() {
        val place = BoardPlace(kept).apply {
            open(Column.Backlog)
            filter("Till")
        }
        val left = rows.drop(1)
        assertNull(place.rows(left).project)
        assertEquals(listOf("b"), place.ids(left))
    }

    @Test fun aNewTaskWaitsForItsImage() {
        val task = BoardPlace(kept).new
        assertNotNull(task.waitsFor)
        task.title("Refund a sale")
        assertNull(task.waitsFor)
        task.uploads.intValue += 1
        assertNotNull(task.waitsFor)
        task.uploads.intValue -= 1
        assertNull(task.waitsFor)
    }

    @Test fun groupsAgainOnlyWhenATaskChanged() {
        val place = BoardPlace(kept)
        val first = place.rows(rows)
        assertSame(first, place.rows(rows.toList()))
        assertNotSame(first, place.rows(rows.drop(1)))
    }
}
