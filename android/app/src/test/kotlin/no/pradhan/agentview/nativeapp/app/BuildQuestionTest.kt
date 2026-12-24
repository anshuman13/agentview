package no.pradhan.agentview.nativeapp.app

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildAsk
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildRemote
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NeedsAnswer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private val SHIPPING = BuildNeeds(
    "Pay back shipping?",
    answers = listOf(NeedsAnswer("Items only", "80 kr"), NeedsAnswer("With shipping", "129 kr"))
)
private val CHECK = BuildAsk(
    "check",
    line = "bun test",
    needs = BuildNeeds(
        "Which one?",
        answers = listOf(NeedsAnswer("The new one", "a"), NeedsAnswer("The approved one", "b"))
    )
)

class BuildQuestionTest {
    private class Fake(var build: EngineBuild?, val refuse: ApiError? = null) : BuildRemote {
        val told = mutableListOf<JsonObject>()
        override suspend fun read(chat: String, run: String) = build
        override suspend fun tell(chat: String, run: String, act: JsonObject) {
            refuse?.let { throw it }
            told += act
        }
    }

    private val notice = Notice(NoticeKind.Approval, "c1", "Build needs you", "", run = true, runId = "r1")
    private fun asking(needs: BuildNeeds) = EngineBuild("r1", questions = listOf(BuildAsk("task", 3, needs = needs)))
    private fun question(f: Fake) = runBlocking { buildAsk(f, notice) }.build!!
    private fun tap(f: Fake, q: BuildQuestion, answer: String) =
        runBlocking { answerBuild(f, false, "c1", q, answer) }

    @Test fun anAnswerGoesToItsTask() {
        val f = Fake(asking(SHIPPING))
        assertEquals(ActionResult.Sent, tap(f, question(f), "Items only"))
        assertEquals(listOf(BuildActs.answer(3, "Items only")), f.told)
    }

    @Test fun aQuestionThatIsAnsweredAlreadyGetsNoAnswer() {
        val f = Fake(asking(SHIPPING))
        val asked = question(f)
        val building = EngineBuild("r1")
        // The task went on, asks something else with the same answers, or its build is gone.
        for (now in listOf(building, asking(SHIPPING.copy(text = "And for gifts?")), null)) {
            f.build = now
            assertEquals(ActionResult.Failed("Already answered"), tap(f, asked, "Items only"))
        }
        assertTrue(f.told.isEmpty())
    }

    @Test fun anAnswerTheServerRefusesSaysWhy() {
        val f = Fake(asking(SHIPPING), ApiError("Its question is already answered", 409))
        val refused = ActionResult.Failed("Not sent: Its question is already answered")
        assertEquals(refused, tap(f, question(f), "Items only"))
    }

    @Test fun onlyTheFirstAnswerRunsTheNewCheckCommand() {
        val f = Fake(EngineBuild("r1", questions = listOf(CHECK)))
        val asked = question(f)
        tap(f, asked, "The new one")
        tap(f, asked, "The approved one")
        assertEquals(listOf(BuildActs.check("bun test", true), BuildActs.check("bun test", false)), f.told)
        f.build = EngineBuild("r1", questions = listOf(CHECK.copy(line = "rm -r x")))
        assertEquals(ActionResult.Failed("Already answered"), tap(f, asked, "The new one"))
    }

    // It has a notice of its own, with Allow and Deny.
    @Test fun aPermissionIsNotTheBuildsQuestion() {
        val request = BuildAsk("request", 3, request = "p", needs = BuildNeeds("Can it run this command?"))
        val f = Fake(EngineBuild("r1", questions = listOf(request)))
        assertEquals(null, runBlocking { buildAsk(f, notice) }.build)
    }

    @Test fun buttonsAreForTwoOrThreeAnswersAndTellCutOnesApart() {
        val same = "Keep the old address of the customer and "
        val long = listOf(NeedsAnswer(same + "ask", "a"), NeedsAnswer(same + "go on", "b"))
        val labels = answerLabels(long)
        assertEquals(2, labels.toSet().size)
        val asks = asksBuild(notice, BuildQuestion(3, text = "Q", answers = long), true)
        assertTrue(asks.detail.contains(same + "go on: b"))
        assertTrue(answerLabels(long.take(1)).isEmpty())
        assertTrue(answerLabels(long + long).isEmpty())
    }
}
