package no.pradhan.agentview.nativeapp.ui

import no.pradhan.agentview.tokens.TokenGen
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class TokenGenTest {
    @Test fun committedTokensMatchTheCss() {
        val css = File("../tokens.css").readText()
        val committed = File("src/main/kotlin/no/pradhan/agentview/nativeapp/ui/Tokens.kt").readText()
        assertEquals(
            "Run ./gradlew generateTokens",
            TokenGen.generate(css, "no.pradhan.agentview.nativeapp.ui"),
            committed
        )
    }
}
