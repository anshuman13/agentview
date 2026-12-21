package no.pradhan.agentview.nativeapp.workspace

import org.junit.Assert.assertEquals
import org.junit.Test

class GitLogicTest {
    @Test fun diffPathPassesBaseAndWsOnlyWhenSet() {
        assertEquals("/api/git/branch", diffPath("branch", mapOf("base" to null), false))
        assertEquals("/api/git/branch?base=feat%2Fx%20y&ws=0", diffPath("branch", mapOf("base" to "feat/x y"), true))
        assertEquals("/api/git/show?hash=abc123", diffPath("show", mapOf("hash" to "abc123"), false))
    }
}
