package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.codexPlace
import no.pradhan.agentview.nativeapp.app.isMemoryRoute
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.Drafts
import no.pradhan.agentview.nativeapp.net.KeyValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val NOW = 200 * DAY_MS

class MemoryPageTest {
    private class Kept : KeyValue {
        private val map = HashMap<String, String?>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String?) { map[key] = value }
    }

    private fun fact(id: String, vararg f: Pair<String, Any>, profile: String = WORK) = Row(
        "facts",
        id,
        profile,
        f = f.associate { (k, v) -> k to if (v is Number) JsonPrimitive(v) else JsonPrimitive(v.toString()) }
    )

    @Test fun oldLinksOpenTheMemoryPage() {
        val claim = claimRoute(fact("a", "text" to "x"))
        assertEquals("wiki:memory#a", claim)
        assertTrue(isMemoryRoute(claim) && isMemoryRoute("wiki:memory"))
        assertFalse(isMemoryRoute("wiki:work:memory-notes"))
        assertEquals("more/memory", codexPlace(claim).route)
        assertEquals("wiki:work:p#a", codexPlace("wiki:work:p#a").route)
    }

    @Test fun eachActionWritesItsStateAndUndoPutsItBack() {
        val undos = ArrayList<() -> Unit>()
        val back = ArrayList<String>()
        val store = CodexStore(
            CoroutineScope(Dispatchers.Unconfined),
            { _, _ -> error("offline") },
            { error("offline") },
            { true },
            {}
        )
        val ops = MemoryOps(store, { _, undo -> undos += undo!! }, { NOW }) { back += it }
        fun check(start: Row, act: (Row) -> Unit, vararg want: Pair<String, Any?>) {
            store.add(start)
            act(start)
            val after = store.current(start)
            for ((k, v) in want) assertEquals("$k of ${start.id}", v, after.str(k))
            undos.removeAt(undos.lastIndex)()
            for ((k, _) in want) assertEquals("$k undone of ${start.id}", start.str(k), store.current(start).str(k))
        }
        val said = fact("said:a", "text" to "a", "at" to 5, "state" to "live")
        check(said, ops::undoSaved, "state" to "rejected", "reject_reason" to "Undone", "decided_at" to "$NOW")
        check(said, ops::pin, "pinned" to "$NOW")
        check(said, ops::retire, "state" to "retired", "doubt" to """{"settled":$NOW}""")
        check(
            said,
            { ops.run(listOf(corrected(it, "b", NOW)), SAVED_NEW) },
            "text" to "b",
            "doubt" to """{"settled":$NOW,"before":{"at":$NOW,"text":"a"}}"""
        )
        val contested = fact("c", "text" to "a", "at" to 5, "contested" to """{"by":"you","at":1,"note":""}""")
        check(contested, { ops.run(listOf(corrected(it, "b", NOW)), SAVED_NEW) }, "contested" to null)
        check(fact("r", "state" to "retired", "at" to 5), ops::restore, "state" to null, "at" to "$NOW")
        check(fact("p", "state" to "proposed"), ops::approve, "state" to "live")
        check(fact("q", "state" to "proposed"), ops::reject, "state" to "rejected", "reject_reason" to null)
        assertEquals(listOf("work:p", "work:q"), back)
    }

    @Test fun aChangeOfAPinnedMemoryStaysPinned() {
        val old = fact("old", "text" to "a", "at" to 1, "state" to "live", "pinned" to 7)
        val next = fact("next", "text" to "b", "at" to 2, "state" to "proposed", "replaces" to "old")
        val store = CodexStore(
            CoroutineScope(Dispatchers.Unconfined),
            { _, _ -> error("") },
            { error("") },
            { true },
            {}
        )
        store.add(old)
        store.add(next)
        MemoryOps(store, { _, _ -> }).approve(next)
        assertEquals("7", store.current(next).str("pinned"))
        assertEquals("next", store.current(old).str("superseded_by"))
    }

    @Test fun aTurnBeginsWithYourLastMessage() {
        fun e(kind: String, at: Long, parent: String? = null, queued: Boolean = false) =
            ChatEvent("$at", kind, at = at, parent = parent, queued = queued)
        assertNull(turnStartAt(emptyList()))
        assertEquals(
            1L,
            turnStartAt(
                listOf(
                    e("user", 1),
                    e("assistant", 2),
                    e("tool_use", 3),
                    e("assistant", 4, "t"),
                    e("user", 5, queued = true)
                )
            )
        )
        assertEquals(3L, turnStartAt(listOf(e("tool_use", 3), e("assistant", 4))))
    }

    @Test fun theListStaysAsItWasUnderAMemory() {
        val kv = Kept()
        val page = MemoryPageState(Drafts(kv))
        page.list(MemoryShow.Personal)
        page.search("short")
        page.visit("personal:a")
        page.edit("personal:a")
        page.type("Shorter")
        // The app was ended, and only what is on the phone is left.
        val later = MemoryPageState(Drafts(kv)).apply { edit("personal:a") }
        assertEquals("Shorter", later.words)
        val back = MemoryPageState(Drafts(kv)).restored(page.saved())
        assertEquals("Shorter", back.words)
        back.leave()
        assertNull(MemoryPageState(Drafts(kv)).apply { edit("personal:a") }.words)
        assertEquals(MemoryPlace.One to listOf("personal:a"), back.place to back.about)
        back.leave()
        assertEquals(listOf(MemoryPlace.All, MemoryShow.Personal, "short"), listOf(back.place, back.show, back.query))
        back.open(MemoryPlace.New)
        back.leave()
        assertEquals(MemoryPlace.All, back.place)
        back.leave()
        assertEquals(MemoryPlace.Ask, back.place)
        // After Restore the list shows what chats are told.
        back.list(MemoryShow.Retired)
        back.visit("work:b")
        back.done()
        assertEquals(MemoryPlace.All to MemoryShow.All, back.place to back.show)
    }

    @Test fun aRuleNeedsAFileItCanGoIn() {
        val rules = MemoryFile("/w/shop/CLAUDE.md", "CLAUDE.md", rules = true, editable = true)
        assertTrue(canAddRule(listOf(rules), null))
        assertTrue(canAddRule(emptyList(), "CLAUDE.md"))
        assertFalse(canAddRule(emptyList(), null))
        assertFalse(canAddRule(listOf(rules.copy(editable = false)), "CLAUDE.md"))
    }
}
