package no.pradhan.agentview.nativeapp.ops

import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.workspace.parseBranchDiff
import no.pradhan.agentview.nativeapp.workspace.parseBranchList
import no.pradhan.agentview.nativeapp.workspace.splitDiff
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BranchPrTest {
    private val prs = listOf(
        PullRequest(1, branch = "a"),
        PullRequest(2, branch = "feat", checks = "failure", review = "APPROVED")
    )

    @Test fun findsThePrOfTheBranch() {
        assertEquals(2, branchPr(prs, "feat")?.number)
        assertNull(branchPr(prs, "main"))
        assertNull(branchPr(listOf(PullRequest(3)), ""))
        assertEquals(1, branchPr(prs, "feat", 1)?.number)
        assertEquals(2, branchPr(prs, "feat", 9)?.number)
    }

    @Test fun summarisesReadiness() {
        assertEquals("#2 · Checks failed · Approved", prStripMeta(prs[1]))
        assertEquals("#4 · Draft", prStripMeta(PullRequest(4, draft = true)))
    }

    @Test fun draftsAFixForFailedChecksAndRequestedChanges() {
        val d = PullRequestDetail(
            checks = listOf(PrCheck("lint", "failure"), PrCheck("test", "success"), PrCheck("build", "failure")),
            reviews = listOf(PrReview("ana", "CHANGES_REQUESTED"), PrReview("bo", "APPROVED")),
        )
        assertEquals(
            "PR #7: fix the failing checks (lint, build) and the changes ana requested. Read the logs and review " +
                "comments with gh, push the fix, and tell me what changed.",
            fixPrPrompt(7, d)
        )
        assertNull(fixPrPrompt(7, PullRequestDetail(checks = listOf(PrCheck("test", "success")))))
    }

    @Test fun readsTheBranchDiff() {
        val diff = "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n x\n+y\n"
        val b = parseBranchDiff(
            """{"base":"main","files":[{"path":"README.md","additions":1,"deletions":0}],""" +
                """"diff":${kotlinx.serialization.json.JsonPrimitive(diff)}}"""
        )
        assertEquals("main", b.base)
        assertEquals(1, b.files.single().additions)
        assertEquals(true, splitDiff(b.diff)["README.md"]?.contains("+y"))
        assertEquals(emptyList<Any>(), b.commits)
    }

    @Test fun readsTheBranchesToCompareAgainst() {
        val l = parseBranchList("""{"branches":["main","origin/main","feature"],"base":"main"}""")
        assertEquals(listOf("main", "origin/main", "feature"), l.branches)
        assertEquals("main", l.base)
    }

    @Test fun readsTheBranchCommits() {
        val b = parseBranchDiff(
            """{"base":"main","files":[],"diff":"","commits":[{"hash":"abc1234","subject":"Add one",""" +
                """"at":1700000000000}]}"""
        )
        assertEquals("abc1234", b.commits.single().hash)
        assertEquals(1700000000000, b.commits.single().at)
    }

    @Test fun aRowShowsTheNumberAndCheckDotOnlyWhenKnown() {
        assertEquals(PrChip("#7", null, ""), prChip(7, null))
        assertEquals(PrChip("#7", DotState.Bad, ""), prChip(7, null, "failure"))
        assertEquals(PrChip("#2 · Approved", DotState.Bad, ""), prChip(2, prs[1]))
        assertEquals(
            PrChip("#9 · Draft", null, "u"),
            prChip(9, PullRequest(9, draft = true, checks = "none", url = "u"))
        )
    }
}
