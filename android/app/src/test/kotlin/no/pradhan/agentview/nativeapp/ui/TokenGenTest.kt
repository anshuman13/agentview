package no.pradhan.agentview.nativeapp.ui

import no.pradhan.agentview.tokens.TokenGen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class TokenGenTest {
    private val css = """
        /* comment { with braces } */
        :root { --sp-4: 8px; --fs-md: 13px; --list-pad: var(--sp-4); --hairline: 1px;
          --shadow-sm: 0 4px 16px; --lh: 1.5; --z-sheet: 50; }
        :root { --type-body-size: var(--fs-md); --type-body-weight: 400; --type-body-line: var(--lh); }
        @media (pointer: coarse) { :root { --fs-md: 16px; } input { font-size: 16px !important; } }
        @media (max-width: 900px) { :root { --sp-4: 99px; } }
    """.trimIndent()

    @Test fun parsesBlocksAndMedia() {
        val blocks = TokenGen.parse(css)
        assertEquals(5, blocks.size)
        assertEquals(listOf(":root"), blocks[1].selectors)
        assertEquals("(pointer: coarse)", blocks[2].media)
        assertEquals("16px", blocks[2].decls["fs-md"])
        assertEquals("0 4px 16px", blocks[0].decls["shadow-sm"])
    }

    @Test fun touchOverridesApplyAndNarrowWindowsDoNot() {
        val vars = TokenGen.vars(TokenGen.parse(css))
        assertEquals("16px", vars["fs-md"])
        assertEquals("8px", vars["sp-4"])
    }

    @Test fun resolvesVarChainsAndFallbacks() {
        val vars = mapOf("a" to "var(--b)", "b" to "4px")
        assertEquals("4px", TokenGen.resolve("var(--a)", vars))
        assertEquals("1px solid 4px", TokenGen.resolve("1px solid var(--a)", vars))
        assertEquals("2px", TokenGen.resolve("var(--missing, 2px)", vars))
        assertNull(TokenGen.resolve("var(--missing)", vars))
    }

    @Test fun sizesOfLinesAndShadows() {
        val out = TokenGen.generate(css, "x")
        assertTrue(out.contains("    val hairline = 1.dp"))
        assertTrue(out.contains("    val shadowSm = 8.dp"))
    }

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
