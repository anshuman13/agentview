package no.pradhan.agentview.nativeapp.travel

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import no.pradhan.agentview.nativeapp.codex.Unsaved
import no.pradhan.agentview.nativeapp.net.FakeKv
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// A trip saved here while another device saves the same trip.
class TripNoteTest {
    private val kv = FakeKv()

    // The note on the server, which keeps its own when it changed since `was`.
    private var server = "Hotel"
    private suspend fun TripNote.send() = save { text, was ->
        if (server == was) server = text
        server
    }

    private fun open() = TripNote(Unsaved(kv), "t", server)

    @Test fun aNoteThatArrivesWhileTypingLeavesTheFieldAlone() = runTest {
        val note = open()
        note.type("Hotel\nRoom 12")
        server = "Hotel\nGate 4"
        note.follow(server)
        assertEquals("Hotel\nRoom 12", note.typed)
        assertTrue(note.clash)
        assertFalse(note.waits)
        // Both are still there when the page opens again.
        assertEquals("Hotel\nRoom 12" to "Hotel\nGate 4", open().let { it.typed to it.other })
        note.keepBoth()
        assertTrue(note.send())
        assertEquals("Hotel\nGate 4\nRoom 12", server)
        assertEquals(server, note.typed)
        assertFalse(open().clash)
    }

    @Test fun aSaveOverANoteChangedElsewhereAsks() = runTest {
        val note = open()
        note.type("Mine")
        server = "Theirs"
        assertFalse(note.send())
        assertEquals("Theirs", server)
        assertTrue(note.clash)
        note.settle(mine = true)
        assertTrue(note.send())
        assertEquals("Mine", server)
        note.undo()
        assertTrue(note.send())
        assertEquals("Theirs", server)
    }

    @Test fun aNoteNotTypedInFollows() {
        val note = open()
        note.follow("New")
        assertEquals("New", note.typed)
        assertFalse(note.waits)
    }

    @Test fun typingDuringASaveStays() = runTest {
        val note = open()
        note.type("One")
        note.save { text, _ ->
            note.type("One two")
            text
        }
        assertEquals("One two", note.typed)
        assertTrue(note.waits)
    }

    @Test fun aFormSendsOnlyWhatItChanged() {
        val trip = Trip("t", "Lyon", "2026-03-09", "2026-03-12", notes = "n")
        fun sent(new: Trip) = Json.parseToJsonElement(tripJson(trip, new)).jsonObject.keys
        assertEquals(setOf("id", "name"), sent(trip.copy(name = "Lyon talk")))
        assertEquals(setOf("id", "from", "to"), sent(trip.copy(to = "2026-03-13")))
    }
}
