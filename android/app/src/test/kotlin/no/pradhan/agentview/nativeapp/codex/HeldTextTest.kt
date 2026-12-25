package no.pradhan.agentview.nativeapp.codex

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.codex.tasks.editedText
import no.pradhan.agentview.nativeapp.codex.tasks.titleEdit
import no.pradhan.agentview.nativeapp.net.FakeKv
import no.pradhan.agentview.nativeapp.ui.wordMarks
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import kotlin.coroutines.EmptyCoroutineContext

// A task or a meeting's notes open here while another device writes the same row.
@OptIn(ExperimentalCoroutinesApi::class)
class HeldTextTest {
    private var clock = 1000L
    private val kv = FakeKv()

    private fun change(table: String, id: String, fields: String, t: Long): String {
        val times = SYNCED_FIELDS.getValue(table).joinToString(",") { """"$it":$t""" }
        return """{"table":"$table","id":"$id","profile":"work","deleted":false,"updated_at":$t,"version":$t,""" +
            """"fields":{$fields},"field_times":{$times}}"""
    }

    private fun task(title: String, text: String, t: Long) =
        change("items", "a", """"title":"$title","text":"$text","status":"open"""", t)

    private fun notes(text: String, t: Long) = change("meetings", "m", """"notes":"$text"""", t)

    private var remote = task("Call Ada", "old", 100)

    private fun reply() = """{"version":$clock,"hasMore":false,"rejected":[],"changes":[$remote]}"""

    private suspend fun TestScope.open(): CodexStore {
        val s = CodexStore(
            this,
            { _, _ -> reply() },
            { reply() },
            { true },
            {},
            { clock },
            EmptyCoroutineContext
        )
        s.sync()
        return s
    }

    private fun field(s: CodexStore, column: String = "text") =
        HeldField(s, Unsaved(kv), (s.state.value.items + s.state.value.meetings).first(), column)

    private suspend fun arrives(s: CodexStore, change: String, vararg fields: HeldField) {
        remote = change
        clock += 1000
        s.sync()
        fields.forEach { it.follow() }
    }

    private val twoTexts =
        Json.parseToJsonElement(File("../../shared/fixtures/two-texts.json").readText()).jsonObject

    @Test fun theDifferenceIsMarkedInBothTexts() {
        fun marked(text: String, marks: List<IntRange>) = marks.foldRight(text) { r, s ->
            s.replaceRange(r, "[" + s.substring(r) + "]")
        }
        for (c in twoTexts.getValue("words").jsonArray.map { it.jsonObject }) {
            val (mine, other) = listOf("mine", "other").map { c.getValue(it).jsonPrimitive.content }
            val plain = listOf(mine, other).map { it.replace(Regex("[\\[\\]]"), "") }
            val (a, b) = wordMarks(plain[0], plain[1])
            assertEquals(mine to other, marked(plain[0], a) to marked(plain[1], b))
        }
    }

    @Test fun theOtherTextSaysWhereAndWhenItWasWritten() {
        fun local(s: String) = LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        val from = twoTexts.getValue("from").jsonObject
        val now = local(from.getValue("now").jsonPrimitive.content)
        for (c in from.getValue("cases").jsonArray.map { it.jsonObject }) {
            val at = local(c.getValue("at").jsonPrimitive.content)
            val app = c.getValue("app").jsonPrimitive.contentOrNull
            val signed = app?.let { mapOf("text@$it" to if ("old" in c) at - 1 else at) }.orEmpty()
            val row = Row("items", "a", WORK, updatedAt = at, f = emptyMap(), times = mapOf("text" to at) + signed)
            assertEquals(c.getValue("phone").jsonPrimitive.content, writtenWhere(row, "text", now))
        }
    }

    @Test fun undoBringsBackTheTextThatWasNotKept() = runTest {
        for (mine in listOf(true, false)) {
            remote = task("Call Ada", "old", 100)
            val s = open()
            val f = field(s)
            f.type("mine")
            arrives(s, task("Call Ada", "theirs", 2000), f)
            f.settle(mine)
            f.undo()
            assertEquals(if (mine) "theirs" else "mine", s.text())
            assertEquals(!mine, f.keptMine)
            f.undo()
            assertEquals(if (mine) "mine" else "theirs", s.text())
        }
    }

    @Test fun undoIsGoneOnceAnotherDeviceChangedTheTextAgain() = runTest {
        val s = open()
        val f = field(s)
        f.type("mine")
        arrives(s, task("Call Ada", "theirs", 2000), f)
        f.settle(mine = false)
        arrives(s, task("Call Ada", "newer", 3000), f)
        assertEquals(null, f.keptMine)
        f.undo()
        assertEquals("newer", s.text())
    }

    private fun CodexStore.text() = state.value.items[0].text

    @Test fun anUntouchedFieldTakesTheOtherTextQuietly() = runTest {
        val s = open()
        val f = field(s)
        arrives(s, task("Call Ada", "theirs", 2000), f)
        assertEquals("theirs", f.typed)
        assertFalse(f.clash)
        f.save()
        assertEquals("theirs", s.text())
        assertEquals(0, s.state.value.pending)
    }

    @Test fun anUntouchedFieldIsNotWrittenOverTheOtherText() = runTest {
        val s = open()
        val f = field(s)
        arrives(s, task("Call Ada", "theirs", 2000))
        f.save()
        assertEquals("theirs", s.text())
    }

    @Test fun aTypedFieldIsSavedAndItsEchoIsNoChangeElsewhere() = runTest {
        val s = open()
        val f = field(s)
        f.type("mine\n")
        f.save()
        assertEquals("mine", s.text())
        f.type("mine and more")
        remote = task("Call Ada", "mine", clock)
        advanceUntilIdle()
        f.follow()
        assertFalse(f.clash)
        assertEquals("mine and more", f.typed)
        f.save()
        assertEquals("mine and more", s.text())
    }

    @Test fun whenBothChangedNeitherTextIsLostUntilOneIsPicked() = runTest {
        for (mine in listOf(true, false)) {
            remote = task("Call Ada", "old", 100)
            val s = open()
            val f = field(s)
            f.type("mine")
            arrives(s, task("Call Ada", "theirs", 2000), f)
            assertTrue(f.clash)
            f.save()
            assertEquals("theirs", s.text())
            assertEquals("theirs", f.other)
            assertEquals("mine", f.typed)
            f.settle(mine)
            assertFalse(f.clash)
            assertEquals(if (mine) "mine" else "theirs", f.typed)
            assertEquals(f.typed, s.text())
            assertFalse(field(s).clash)
        }
    }

    @Test fun anOpenChoiceIsBackWhenTheFieldOpensAgain() = runTest {
        val s = open()
        val f = field(s)
        f.type("mine")
        arrives(s, task("Call Ada", "theirs", 2000))
        f.save()
        val again = field(s)
        assertTrue(again.clash)
        assertEquals("mine", again.typed)
        again.settle(false)
        assertEquals("theirs", field(s).typed)
    }

    @Test fun theSameTextOnBothSidesIsNoClash() = runTest {
        val s = open()
        val f = field(s)
        f.type("same")
        arrives(s, task("Call Ada", "same", 2000), f)
        assertFalse(f.clash)
        arrives(s, task("Call Ada", "later", 3000), f)
        assertFalse(f.clash)
        assertEquals("later", f.typed)
    }

    @Test fun aChangeToTheTitleLeavesTheTypedTextAlone() = runTest {
        val s = open()
        val title = field(s, "title")
        val text = field(s)
        text.type("mine")
        arrives(s, task("Call Bob", "old", 2000), title, text)
        assertFalse(title.clash || text.clash)
        title.save()
        text.save()
        assertEquals("Call Bob", s.state.value.items[0].title)
        assertEquals("mine", s.text())
    }

    @Test fun anEditOnTheTaskPageKeepsWhatAnotherDeviceChanged() = runTest {
        remote = task("Plan ~2h", "Repeats: every month 09:00\\nold", 100)
        val s = open()
        val title = field(s, "title")
        val text = field(s)
        title.type(titleEdit(title.typed).copy(text = "Plan the talk").title)
        text.type(editedText(text.typed, "mine"))
        arrives(s, task("Plan it ~1h", "Repeats: every month 09:00\\ntheirs", 2000), title, text)
        assertTrue(title.clash && text.clash)
        title.save()
        text.save()
        assertEquals("Plan it ~1h", s.state.value.items[0].title)
        assertEquals("Repeats: every month 09:00\ntheirs", s.text())
        title.settle(mine = true)
        text.settle(mine = true)
        assertEquals("Plan the talk ~2h", s.state.value.items[0].title)
        assertEquals("Repeats: every month 09:00\nmine", s.text())
    }

    @Test fun anEmptyTitleIsNotSaved() = runTest {
        val s = open()
        val title = field(s, "title")
        title.type(" ")
        title.save()
        assertEquals("Call Ada", s.state.value.items[0].title)
    }

    @Test fun savedNotesThatNeverReachedTheHubAskToo() = runTest {
        remote = notes("old", 100)
        val s = open()
        val f = field(s, "notes")
        f.type("mine")
        f.save()
        assertEquals("mine", s.state.value.meetings[0].str("notes"))
        arrives(s, notes("theirs", 9000), f)
        assertTrue(f.clash)
        assertEquals("mine", f.typed)
        f.save()
        assertEquals("theirs", s.state.value.meetings[0].str("notes"))
    }

    @Test fun anActionThatWritesTheTextAndItsUndoAreNoChangeElsewhere() = runTest {
        val s = open()
        val f = field(s)
        f.type("mine")
        f.save()
        s.update(s.state.value.items[0], mapOf("text" to "mine, moved"))
        f.rewritten { "$it, moved" }
        f.follow()
        assertFalse(f.clash)
        assertEquals("mine, moved", f.typed)
        s.update(s.state.value.items[0], mapOf("text" to "mine"))
        f.follow()
        assertFalse(f.clash)
        assertEquals("mine", f.typed)
    }
}
