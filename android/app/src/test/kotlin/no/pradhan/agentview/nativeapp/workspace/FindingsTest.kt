package no.pradhan.agentview.nativeapp.workspace

import org.junit.Assert.assertEquals
import org.junit.Test

class FindingsTest {
    @Test fun clampsPastTheEndToTheLastLine() = assertEquals(9, findingScroll(412, 10))
}
