package no.pradhan.agentview.nativeapp.ops

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class DeployLogicTest {
    @Test fun aDeployNamesTheCommitTheQuestionShowed() {
        val v = parseDeployVersion("""{"ref":"main","sha":"abc","question":"Deploy 1 change to prod?","detail":"d"}""")
        assertEquals(
            Json.parseToJsonElement("""{"app":"shop","env":"shop/prod","ref":"main","sha":"abc"}"""),
            Json.parseToJsonElement(deployBody("shop", "shop/prod", v))
        )
    }
}
