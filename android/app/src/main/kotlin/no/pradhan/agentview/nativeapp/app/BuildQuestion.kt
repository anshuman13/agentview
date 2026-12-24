package no.pradhan.agentview.nativeapp.app

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.buildpage.Question
import no.pradhan.agentview.nativeapp.chat.buildpage.questions
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildRemote
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NeedsAnswer
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.sendFailure
import java.util.concurrent.ConcurrentHashMap

// A build's question in a notification, and the answer a button there sends.

// `question` of PushExtra (shared/node/pushPayload.ts), without its text when that did not fit. check: about the check
// command in `line`. run: the build, which a push names beside it.
@Serializable
data class BuildQuestion(
    val task: Int = 0,
    val check: Boolean = false,
    val line: String? = null,
    val text: String = "",
    val example: String? = null,
    val answers: List<NeedsAnswer> = emptyList(),
    val run: String = ""
)

private fun Question.told() = BuildQuestion(n ?: 0, n == null, line, needs.text, needs.example, needs.answers)

// A permission has its own notice.
private fun told(b: EngineBuild) = questions(b).filter { it.request == null }

// A task can ask again, so its number alone does not say it is the same question.
private fun Question.isSame(q: BuildQuestion) =
    needs.text == q.text && if (n == null) q.check && line == q.line else !q.check && n == q.task

private const val MIN_BUTTONS = 2
private const val MAX_BUTTONS = 3

// The characters all buttons share: Android cuts what does not fit in their one row.
private const val LABEL_ROOM = 50

private fun withResult(a: NeedsAnswer) = listOf(a.text, a.result).filter { it.isNotEmpty() }.joinToString()

// The answers' buttons, with the result where all of them fit. An answer that is cut has its number in front.
fun answerLabels(answers: List<NeedsAnswer>): List<String> {
    if (answers.size !in MIN_BUTTONS..MAX_BUTTONS) return emptyList()
    val room = LABEL_ROOM / answers.size
    val full = answers.map(::withResult)
    val texts = answers.map { it.text }
    return listOf(full, texts).firstOrNull { all -> all.all { it.length <= room } }
        ?: texts.mapIndexed { i, t -> "${i + 1}. $t".take(room) }
}

// The notice with what the build asks, under the build's title. Without `answers` it only tells.
fun asksBuild(n: Notice, q: BuildQuestion, answers: Boolean): Notice {
    if (q.text.isEmpty()) return n
    val labels = answerLabels(q.answers).takeIf { answers }.orEmpty()
    val listed = q.answers.mapIndexed { i, a -> "${i + 1}. ${a.text}: ${a.result}" }
        .takeIf { labels != q.answers.map(::withResult) }.orEmpty()
    val detail = listOfNotNull(q.text, q.example?.ifEmpty { null }) + listed
    return n.copy(
        body = q.text,
        sub = n.sub.ifEmpty { n.body },
        detail = detail.joinToString("\n"),
        options = labels,
        build = q.copy(run = n.runId)
    )
}

// The event stream only says that a build needs you, so what it asks is read. When that fails the notice stays as it
// is.
suspend fun buildAsk(remote: BuildRemote, n: Notice): Notice =
    attempt { remote.read(n.chatId, n.runId)?.let(::told)?.firstOrNull() }.getOrNull()
        ?.let { asksBuild(n, it.told(), answers = true) } ?: n

private val sending = ConcurrentHashMap.newKeySet<String>()

// Sends the answer of a button, only while the build still asks that question. A second tap while the first is on its
// way does nothing.
suspend fun answerBuild(
    remote: BuildRemote,
    readOnly: Boolean,
    chat: String,
    q: BuildQuestion,
    answer: String
): ActionResult {
    val key = "${q.run} ${q.task} ${q.check}"
    return when {
        readOnly -> ActionResult.ReadOnly
        !sending.add(key) -> ActionResult.Sent
        else -> try {
            attempt { sendAnswer(remote, chat, q, answer) }.getOrElse { ActionResult.Failed("Not sent: ${why(it)}") }
        } finally {
            sending.remove(key)
        }
    }
}

private fun why(e: Throwable) = if (e is Exception) sendFailure(e).text else e.javaClass.simpleName

private suspend fun sendAnswer(remote: BuildRemote, chat: String, q: BuildQuestion, answer: String): ActionResult {
    val build = remote.read(chat, q.run)
    val open = build?.let(::told)?.firstOrNull { it.isSame(q) }
    val picked = open?.needs?.answers?.firstOrNull { it.text == answer }
    if (open == null || picked == null) return ActionResult.Failed(ANSWERED)
    remote.tell(chat, q.run, answerAct(open, answer))
    return ActionResult.Sent
}

// The first answer about the check command runs it.
fun answerAct(question: Question, text: String): JsonObject = when (question.n) {
    null -> BuildActs.check(question.line, run = text == question.needs.answers.firstOrNull()?.text)
    else -> BuildActs.answer(question.n, text)
}
