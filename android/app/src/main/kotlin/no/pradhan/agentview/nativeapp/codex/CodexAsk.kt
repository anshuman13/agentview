package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.meetings.jsonList
import no.pradhan.agentview.nativeapp.codex.meetings.meetingMarkdown
import no.pradhan.agentview.nativeapp.codex.meetings.othersOf
import no.pradhan.agentview.nativeapp.codex.tasks.split
import java.net.URLDecoder
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// web/src/hub/ask/data.ts askText: the question with the open items and, by profile, the meetings the chat needs.
private fun fmt(
    t: Long,
    pattern: String
) = DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(Instant.ofEpochMilli(t).atZone(codexZone))

private fun line(r: Row): String {
    val bits = listOfNotNull(
        r.source?.takeIf {
            it.isNotEmpty() && it != "capture"
        },
        r.at?.let { "due ${fmt(it, "EEE HH:mm")}" },
        r.sourceUrl?.takeIf { it.isNotEmpty() }
    )
    return "- [${r.profile}] ${shownTitle(r)}${if (bits.isNotEmpty()) " (${bits.joinToString(", ")})" else ""}"
}

private fun day(t: Long) = fmt(t, "EEE, d MMM")

// How far back others' actions and ahead personal plans reach, and how many lines of each the prompt holds.
private const val OTHERS_DAYS = 14
private const val OTHERS_SHOWN = 80
private const val PLAN_DAYS = 4L
private const val PLANS_SHOWN = 30
private const val OPEN_SHOWN = 60
private const val MIN_WORD = 4

private fun othersText(meetings: List<Row>, now: Long) = meetings.filter {
    !it.deleted && it.startsAt != null && it.startsAt!! > now - OTHERS_DAYS * DAY_MS && it.startsAt!! < now
}
    .flatMap { m ->
        othersOf(
            m
        ).map { "- ${day(m.startsAt!!)} \"${meetingTitle(m)}\": ${it.who}: ${it.what}" }
    }.take(OTHERS_SHOWN)

private fun plansText(meetings: List<Row>, now: Long): String {
    val from = dayStart(now)
    val to = dayPlus(now, PLAN_DAYS) - 1
    val plans = meetings.filter {
        !it.deleted && it.profile == PERSONAL && it.startsAt != null && it.startsAt!! in from..to
    }
        .sortedBy { it.startsAt }
        .take(PLANS_SHOWN)
        .map { "- ${day(it.startsAt!!)} ${clock(it.startsAt!!)} ${meetingTitle(it)}" }
    return "\nMy personal meetings, today and the next 3 days:\n${if (plans.isEmpty()) {
        "No personal meetings in the next 3 days."
    } else {
        plans.joinToString(
            "\n"
        )
    }}"
}

private val PERSONAL_WORDS = Regex(
    "\\b(trip|travel|train|flight|fly|eurostar|hotel|airbnb|holiday|vacation|ferie|reise|museum|tickets?|restaurant|" +
        "dinner|birthday|family|kids|weekend|booking|upgrade)\\b",
    RegexOption.IGNORE_CASE
)
private val WORK_WORDS = Regex(
    "\\b(slack|linear|jira|pr|pull request|oncall|on-call|standup|sprint|deploy|incident|ticket|review|roadmap|okr|" +
        "team|colleague|1:1)\\b",
    RegexOption.IGNORE_CASE
)
private val NON_WORD = Regex("[^\\p{L}\\p{N}]+")
private fun words(t: String) = t.lowercase().split(NON_WORD).filter { it.length >= MIN_WORD }.toSet()

// web/src/hub/ask/data.ts guessProfile: work or personal for a question asked with the All filter.
fun guessProfile(
    question: String,
    meetings: List<Row>,
    fallback: String,
    now: Long = System.currentTimeMillis()
): String {
    val q = words(question)
    val near = meetings.filter {
        !it.deleted && it.startsAt != null && it.startsAt!! > now - DAY_MS &&
            it.startsAt!! < now + DAYS_PER_WEEK * DAY_MS
    }
    fun hits(p: String) = near.count { m -> m.profile == p && words(m.title ?: "").any { it in q } }
    val personal = (if (PERSONAL_WORDS.containsMatchIn(question)) 2 else 0) + hits(PERSONAL)
    val work = (if (WORK_WORDS.containsMatchIn(question)) 2 else 0) + hits(WORK)
    return if (personal > work) PERSONAL else if (work > personal) WORK else fallback
}

fun askText(
    question: String,
    profile: String,
    items: List<Row>,
    about: Row? = null,
    meetings: List<Row> = emptyList(),
    now: Long = System.currentTimeMillis()
): String {
    val open = items.filter { !it.deleted && it.status == "open" }.take(OPEN_SHOWN)
    val personal = profile == PERSONAL
    val others = if (personal) emptyList() else othersText(meetings, now)
    return listOfNotNull(
        question,
        about?.let { "\nAbout this item:\n${line(it)}${it.text?.let { t -> "\n$t" } ?: ""}" },
        if (open.isNotEmpty()) "\nMy open items in Codex:\n${open.joinToString("\n") { line(it) }}" else null,
        if (others.isNotEmpty()) "\nWhat others took on in recent meetings:\n${others.joinToString("\n")}" else null,
        if (personal) {
            plansText(
                meetings,
                now
            )
        } else {
            "\nUse my Slack, Calendar, Gmail and Linear connectors when the question needs them. " +
                "They are my work accounts: if the question is about my private life (travel, family, personal " +
                "bookings), do not search them and reply in one line that it belongs in Personal."
        },
        if (personal) {
            "\nRead these events in Calendar for location and notes. Then use Calendar, Gmail and web search to " +
                "suggest concrete alternatives near where I am, each with opening hours and travel time. " +
                "Change the calendar only after I confirm."
        } else {
            null
        },
    ).joinToString("\n")
}

// askText with only the items and meetings of profile p.
fun askIn(st: CodexState, q: String, p: String, about: Row? = null) =
    askText(q, p, st.items.filter { it.profile == p }, about, st.meetings.filter { it.profile == p })

// web/src/hub/ask/data/ask.ts meetingAsk: Ask Claude about a meeting; shared/fixtures/meeting-ask.json holds the
// texts.
fun meetingAsk(m: Row, actions: List<Row>, now: Long): String {
    val upcoming = m.startsAt?.let { it > now } == true
    val ask = if (upcoming) "Help me prepare for this meeting." else "Help me with this meeting."
    return "$ask\n\nAbout this meeting:\n${meetingMarkdown(m, actions)}"
}

// web/src/hub/ask/data/ask.ts meetingAskText: a typed question about a meeting; shared/fixtures/meeting-ask-text.json
// holds the texts.
fun meetingAskText(question: String, m: Row, actions: List<Row>): String {
    val people = m.people
    val names = (
        if (people?.startsWith("[") == true) {
            jsonList(
                people
            )
        } else {
            listOf(people)
        }
        ).filter { !it.isNullOrEmpty() }
    val decisions = jsonList(m.str("decisions"))
    val others = othersOf(m)
    return listOfNotNull(
        question,
        "\nAbout the meeting \"${meetingTitle(
            m
        )}\" (${m.startsAt?.let { fmt(it, "EEE, MMM d 'at' HH:mm") } ?: ""}) with ${names.joinToString(
            ", "
        ).ifEmpty { "no listed people" }}.",
        m.str("notes")?.takeIf { it.isNotEmpty() }?.let { "\nMy notes:\n$it" },
        m.str("summary")?.takeIf { it.isNotEmpty() }?.let { "\nSummary:\n$it" },
        if (decisions.isNotEmpty()) "\nDecisions:\n${decisions.joinToString("\n") { "- $it" }}" else null,
        if (actions.isNotEmpty()) {
            "\nActions from it (open and done are mine, suggested probably mine, unassigned nobody took, " +
                "dismissed not mine):\n${actions.joinToString("\n") { "- [${it.status}] ${shownTitle(it)}" }}"
        } else {
            null
        },
        if (others.isNotEmpty()) {
            "\nWhat others took on:\n${others.joinToString(
                "\n"
            ) { "- ${it.who}: ${it.what}" }}"
        } else {
            null
        },
        "\nUse my Calendar, Slack and Linear connectors when the question needs them.",
    ).joinToString("\n")
}

// web codex/AskBar.tsx prepText: Prep on the Up next meeting; shared/fixtures/prep-text.json holds the texts.
fun prepText(
    m: Row
) = "Prepare me for \"${meetingTitle(
    m
)}\" at ${clock(
    m.startsAt!!
)}: who is in it, related Slack threads, Linear issues and docs, and what is still open from the last time we met."

// shared/tasks/taskChat.ts taskChatPrompt: the first message of a chat started from a task.
fun taskChatPrompt(
    id: String?,
    status: String?,
    title: String?,
    text: String?,
    sourceUrl: String?,
    sameProfile: Boolean = false
) =
    listOf(
        title,
        text,
        sourceUrl,
        if (!id.isNullOrEmpty() && status != "note" && sameProfile) {
            "AgentView task [$id]. When the work is done, set its status to done with mcp__agentview__data_write."
        } else {
            null
        }
    )
        .mapNotNull { it?.trim()?.ifEmpty { null } }.joinToString("\n\n")

// shared/chat/chatLink.ts chatSessionOf: the saved chat id of a ?session= link, else null.
fun chatSessionOf(url: String?): String? =
    Regex("[?&]session=([^&#]+)").find(url ?: "")?.groupValues?.get(1)?.let {
        runCatching { URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrDefault(it)
    }
