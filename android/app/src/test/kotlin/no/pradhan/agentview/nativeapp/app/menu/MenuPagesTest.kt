package no.pradhan.agentview.nativeapp.app.menu

import org.junit.Assert.assertEquals
import org.junit.Test

class MenuPagesTest {
    // What More, the drawer and its Status led to. Home, Tasks and Meetings are tabs.
    private val before = setOf(
        "more/finance", "more/travel", "more/memory", "more/usage", "more/files", "more/terminal", "more/changes",
        "more/github", "more/sketches", "more/mcp", "more/deploy", "more/settings", "list/wiki", "list/jobs",
        "list/board", "list/projects", STATUS
    )

    private fun shown(deploy: Boolean, vararg hidden: String) =
        listOf(MENU, TOOLS).flatMap { shownGroups(it, deploy, hidden.toList()) }

    private fun routes(deploy: Boolean, vararg hidden: String) =
        shown(deploy, *hidden).flatMap { it.pages }.map { it.route }

    @Test fun everyPageIsInTheMenuOrToolsOnce() =
        assertEquals((before + TOOLS_ROUTE).sorted(), routes(true).sorted())

    @Test fun withoutDeployOnlyDeployIsGone() =
        assertEquals((before + TOOLS_ROUTE - "more/deploy").sorted(), routes(false).sorted())

    @Test fun aHiddenPageIsLeftOut() {
        assertEquals(
            (before + TOOLS_ROUTE - "more/files" - "more/travel").sorted(),
            routes(true, "more:files", "page:travel").sorted()
        )
        assertEquals(
            listOf(null, "Mac", "Project", "Agents", "Mordin"),
            shown(true, "page:travel", "page:finance").map { it.label }
        )
    }
}
