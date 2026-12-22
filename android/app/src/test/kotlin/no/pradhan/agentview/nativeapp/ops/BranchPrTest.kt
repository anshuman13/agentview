package no.pradhan.agentview.nativeapp.ops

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
}
