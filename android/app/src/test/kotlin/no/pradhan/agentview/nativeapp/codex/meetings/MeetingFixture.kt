package no.pradhan.agentview.nativeapp.codex.meetings

import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture
import no.pradhan.agentview.nativeapp.codex.overview.HomeFixture.at

// Meetings around Tuesday 22 December 2026 16:05 with invented people, for the pictures of Meetings.
internal object MeetingFixture {
    private const val LINK = "https://meet.example.com/room"
    private const val GRACE = """["Grace Hopper"]"""
    private const val TEAM = """["Ada Lovelace","Grace Hopper","Barbara Liskov"]"""

    private fun met(id: String, title: String, day: Int, from: String, to: String, vararg f: Pair<String, Any?>) =
        HomeFixture.meeting("cal:$id", title, at(from, day), at(to, day), "calendar_url" to LINK, *f)

    val live = met("grace", "1:1 with Grace", 22, "16:00", "16:35", "people" to GRACE)
    val coming = met("design", "Design review", 22, "16:50", "17:30", "people" to TEAM, "notes" to "Ask about the date")
    val ended = met(
        "rollout",
        "Rollout planning",
        22,
        "13:00",
        "13:45",
        "people" to TEAM,
        "transcript" to "done",
        "summary" to "The shops start in **January**, two weeks after the training. The first twelve get help on site.",
        "decisions" to """["Start with twelve shops","Train on 8 January"]"""
    )
    private val before = met(
        "design-before",
        "Design review",
        8,
        "16:50",
        "17:30",
        "people" to TEAM,
        "room" to "Blue",
        "transcript" to "done",
        "summary" to "The new header is almost done.",
        "others" to """[{"who":"Barbara Liskov","what":"Send the new icons"}]"""
    )
    private val meetings = listOf(
        live,
        coming,
        ended,
        before,
        met("interview", "Customer interview: Nordic Bikes", 23, "09:15", "10:00", "people" to TEAM),
        met("lunch", "Lunch with the shops team", 23, "11:30", "12:15", "people" to TEAM),
        met("sync", "Weekly sync", 24, "10:00", "10:30", "people" to TEAM),
        met("standup", "Budget check", 21, "09:00", "09:30", "people" to TEAM, "summary" to "On budget."),
        met("hiring", "Hiring", 21, "14:00", "14:30", "people" to TEAM),
        met("retro", "Look back at the pilot", 18, "14:00", "15:00", "people" to TEAM)
    )
    private val items = listOf(
        HomeFixture.ask("room", "Book a room for the review", "Grace Hopper · DM", 7),
        HomeFixture.item("budget", "Waiting on Grace: the budget for January", made = at("09:00", 21)),
        HomeFixture.ask("header", "Share the header sketch", "Ada Lovelace · #design", 2),
        HomeFixture.item("invite", "Invite the first twelve shops", "meeting_id" to "cal:rollout"),
        HomeFixture.item("trainer", "Find a trainer", "meeting_id" to "cal:rollout", "status" to "suggested"),
        HomeFixture.item("price", "Check the price", "meeting_id" to "cal:rollout", "status" to "done")
    )
    val full = CodexState(items = items, meetings = meetings, loaded = true)
}
