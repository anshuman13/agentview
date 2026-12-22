package no.pradhan.agentview.nativeapp.codex.memory

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.isMemoryRoute
import no.pradhan.agentview.nativeapp.app.routeFor
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.DAY_MS
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.net.ChatEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val NOW = 200 * DAY_MS

class MemoryPageTest {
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
        assertEquals("more/memory", routeFor(DeepLink(codexRoute = claim)))
        assertEquals("assistant", routeFor(DeepLink(codexRoute = "wiki:work:p#a")))
    }

    @Test fun aMemoryIsFoundInEachGroup() {
        val facts = listOf(
            fact("wait", "text" to "a", "at" to NOW, "state" to "proposed"),
            fact("new", "text" to "b", "at" to NOW),
            fact("newer", "text" to "c", "at" to NOW + 1),
            fact("old", "text" to "d", "at" to DAY_MS),
            fact("gone", "text" to "e", "at" to NOW, "state" to "retired")
        )
        val g = memoryGroups(facts, emptyList(), "", NOW)
        val at = listOf("wait", "newer", "new", "old", "gone").associateWith { memorySpot(g, 2, it)!!.index }
        // head, then header and rows: 1 waiting, 2 yours, 1 stale, 2 folders, 1 retired
        assertEquals(mapOf("wait" to 2, "newer" to 4, "new" to 5, "old" to 7, "gone" to 12), at)
        assertTrue(memorySpot(g, 2, "gone")!!.retired)
        assertEquals(9, memorySpot(g, 0, "gone")!!.index)
        assertNull(memorySpot(g, 0, "none"))
    }

    @Test fun theHeadSaysHowManyMemoriesReachAChat() {
        val long = "x".repeat(5_000)
        val two = listOf(fact("a", "text" to long, "at" to 2), fact("b", "text" to "b", "at" to 1, profile = PERSONAL))
        assertNull(reachText(emptyList()))
        assertEquals("All 2 reach new chats", reachText(two))
        assertEquals("2 of 3 reach new chats", reachText(two + fact("c", "text" to long, "at" to 1)))
    }

    @Test fun aSavedMemoryShowsUndoForADay() {
        assertTrue(showsUndo(fact("said:a", "at" to NOW - DAY_MS + 1), NOW))
        assertFalse(showsUndo(fact("said:a", "at" to NOW - DAY_MS), NOW))
        assertFalse(showsUndo(fact("learn:a", "at" to NOW), NOW))
    }

    @Test fun eachActionWritesItsStateAndUndoPutsItBack() {
        val undos = ArrayList<() -> Unit>()
        val store = CodexStore(
            CoroutineScope(Dispatchers.Unconfined),
            { _, _ -> error("offline") },
            { error("offline") },
            { true },
            {}
        )
        val ops = MemoryOps(store, { _, undo -> undos += undo!! }) { NOW }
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
        check(said, ops::retire, "state" to "retired")
        check(said, ops::confirm, "at" to "$NOW")
        check(said, { ops.edit(it, "b") }, "text" to "b")
        check(fact("r", "state" to "retired"), ops::restore, "state" to null)
        check(fact("p", "state" to "proposed"), ops::approve, "state" to "live")
        check(fact("q", "state" to "proposed"), ops::reject, "state" to "rejected", "reject_reason" to null)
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

    @Test fun aFolderSaysWhatItHolds() {
        fun folder(vararg files: String) = MemoryFolder("/w/shop", files.map { FolderFile(it, "f") })
        val memory = "/a/.claude/projects/-w-shop/memory"
        assertEquals(
            "Rules and 2 memory files",
            folderMeta(folder("/w/shop/CLAUDE.md", "$memory/a.md", "$memory/b.md"))
        )
        assertEquals("1 memory file", folderMeta(folder("$memory/a.md")))
        assertEquals("Rules", folderMeta(folder("/w/shop/AGENTS.md")))
    }

    @Test fun aRuleNeedsAFileItCanGoIn() {
        val rules = MemoryFile("/w/shop/CLAUDE.md", "CLAUDE.md", rules = true, editable = true)
        assertTrue(canAddRule(listOf(rules), null))
        assertTrue(canAddRule(emptyList(), "CLAUDE.md"))
        assertFalse(canAddRule(emptyList(), null))
        assertFalse(canAddRule(listOf(rules.copy(editable = false)), "CLAUDE.md"))
    }
}
