package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.composer.MAX_ROWS
import no.pradhan.agentview.nativeapp.chat.composer.Part
import no.pradhan.agentview.nativeapp.chat.composer.QUICK_REPLIES
import no.pradhan.agentview.nativeapp.chat.composer.Trigger
import no.pradhan.agentview.nativeapp.chat.composer.acceptSuggestion
import no.pradhan.agentview.nativeapp.chat.composer.commandTrigger
import no.pradhan.agentview.nativeapp.chat.composer.quickReplies
import no.pradhan.agentview.nativeapp.chat.composer.rankCommands
import no.pradhan.agentview.nativeapp.chat.composer.rankFiles
import no.pradhan.agentview.nativeapp.chat.composer.shellCommand
import no.pradhan.agentview.nativeapp.chat.composer.userParts
import no.pradhan.agentview.nativeapp.net.CommandInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ComposerLogicTest {
    private val cmds =
        listOf(
            CommandInfo("compact"),
            CommandInfo("clear"),
            CommandInfo("code-review"),
            CommandInfo("review"),
            CommandInfo("init")
        )

    @Test
    fun triggerFindsTheSlashWordAtTheCaret() {
        assertEquals(Trigger(0, "co"), commandTrigger("/co", 3))
        assertEquals(Trigger(6, ""), commandTrigger("hello /", 7))
        assertNull(commandTrigger("a/b", 3))
        assertEquals(Trigger(4, "Ses", file = true), commandTrigger("fix @Ses", 8))
        assertNull(commandTrigger("me@x", 4))
        assertEquals(
            listOf("web/src/Sessions.tsx", "android/Sessions.kt"),
            rankFiles(listOf("README.md", "android/Sessions.kt", "web/src/Sessions.tsx"), "sessions.t")
        )
        assertNull(commandTrigger("/co now", 7))
        assertEquals(Trigger(0, "c"), commandTrigger("/c more text", 2))
    }

    @Test
    fun commandsRankPrefixThenInnerThenScattered() {
        assertEquals(listOf("clear", "compact", "code-review"), rankCommands(cmds, "c").map { it.name }.take(3))
        assertEquals(listOf("review", "code-review"), rankCommands(cmds, "rev").map { it.name })
        assertEquals(listOf("code-review"), rankCommands(cmds, "cdrv").map { it.name })
        assertEquals(emptyList<String>(), rankCommands(cmds, "zzz").map { it.name })
        assertEquals(MAX_ROWS, rankCommands(List(20) { CommandInfo("c$it") }, "c").size)
    }

    @Test
    fun acceptingASuggestionReplacesTheWordAndAddsASpace() {
        assertEquals("/compact " to 9, acceptSuggestion("/co", 0, 3, "/compact"))
        assertEquals("hi /clear  tail" to 10, acceptSuggestion("hi /c tail", 3, 5, "/clear"))
    }

    @Test
    fun userMessagesSplitIntoTextAndImages() {
        assertEquals(
            listOf(Part.Text("look"), Part.Image("/tmp/a.png"), Part.Text("and this")),
            userParts("look [Image: /tmp/a.png] and this"),
        )
        assertEquals(listOf(Part.Image("/x.png")), userParts("[Image: /x.png] "))
        assertEquals(listOf(Part.Text("plain")), userParts("plain"))
    }

    @Test fun bangIsAShellCommand() {
        assertEquals("git status", shellCommand("  ! git status "))
        assertNull(shellCommand("!"))
        assertNull(shellCommand("why ! here"))
    }

    @Test fun planStartsReadOnlyWhereTheProviderHasNone() {
        assertEquals("readOnly", startModeFor("plan", "codex"))
        assertEquals("default", startModeFor("acceptEdits", "codex"))
        assertEquals("plan", startModeFor("plan", "claude"))
        assertNull(startModeFor(null, "codex"))
    }

    @Test fun offersQuickRepliesOnlyAfterAFinishedQuestion() {
        fun say(
            t: String,
            streaming: Boolean = false
        ) = no.pradhan.agentview.nativeapp.net.ChatEvent(t, "assistant", t, streaming)
        val user = no.pradhan.agentview.nativeapp.net.ChatEvent("u", "user", "hi")
        assertEquals(QUICK_REPLIES, quickReplies(listOf(user, say("Should I push it? "))))
        assertEquals(emptyList<String>(), quickReplies(listOf(user, say("Should I push it?", true))))
        assertEquals(emptyList<String>(), quickReplies(listOf(user, say("Done."))))
        assertEquals(emptyList<String>(), quickReplies(listOf(say("Should I?"), user)))
    }
}
