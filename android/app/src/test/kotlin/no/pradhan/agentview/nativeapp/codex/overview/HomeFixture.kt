package no.pradhan.agentview.nativeapp.codex.overview

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.toJson
import no.pradhan.agentview.nativeapp.net.LiveChat
import java.time.LocalDateTime
import java.time.ZoneId

// Tuesday 22 December 2026 with invented people and work, for the tests of Home and Go through.
internal object HomeFixture {
    val zone: ZoneId = ZoneId.of("Europe/Oslo")
    const val LINK = "https://slack.example.com/archives/rollout"
    val now = at("16:05")

    fun at(clock: String, day: Int = 22): Long =
        LocalDateTime.parse("2026-12-%02dT%s".format(day, clock)).atZone(zone).toInstant().toEpochMilli()

    fun item(id: String, title: String, vararg f: Pair<String, Any?>, made: Long = now) = Row(
        "items",
        id,
        WORK,
        times = mapOf("source" to made),
        f = (mapOf("title" to title, "status" to "open") + f).mapValues { toJson(it.value) }
    )

    fun ask(id: String, title: String, people: String, hours: Int, vararg f: Pair<String, Any?>) =
        item(id, title, "source" to "slack", "people" to people, "source_url" to LINK, *f, made = now - hours * HOUR)

    fun meeting(id: String, title: String, start: Long, end: Long, vararg f: Pair<String, Any?>) = Row(
        "meetings",
        id,
        WORK,
        f = (mapOf("title" to title, "starts_at" to start, "ends_at" to end) + f).mapValues { toJson(it.value) }
    )

    val rollout = ask(
        "rollout",
        "Can the rollout start on a Monday?",
        "Ada Lovelace · #rollout",
        2,
        "text" to "The shops ask for a date. Can the rollout start on a Monday, or do we wait for the training?",
        "draft" to "Monday 11 January works. The training is done the Friday before, so the shops can start."
    )
    val room = ask("room", "Book a room for the design review", "Barbara Liskov · DM", 7)
    val badges = item(
        "badges",
        "Order badges for the new shops",
        "status" to "suggested",
        "text" to "Twelve shops open in January and each needs four.",
        made = now - 9 * HOUR
    )
    val login = LiveChat(
        "login",
        "Fix the login bug",
        "/repo/agentview",
        pending = 1,
        ask = "Run the tests?",
        lastActive = now,
        request = buildJsonObject {
            put("kind", "permission")
            put("id", "p1")
            put("toolName", "Bash")
            put("title", "Run the tests?")
            put("detail", "bun run test")
        }
    )
    val oneToOne = meeting(
        "grace",
        "1:1 with Grace",
        at("16:00"),
        at("16:35"),
        "calendar_url" to "https://meet.example.com/grace"
    )
    val interview = meeting("interview", "Customer interview: Nordic Bikes", at("23:20"), at("23:50"))
    val plan = item(
        "plan",
        "Write the rollout plan",
        "at" to at("16:30"),
        "text" to "- [x] Shops\n- [x] Dates\n- [ ] Training\n- [ ] Costs"
    )
    val milk = item("milk", "Buy milk and coffee", "at" to at("18:00")).copy(profile = PERSONAL)
    val travel = item("travel", "Approve the travel expenses", "at" to at("09:00"))
    val late = item("late", "Book a dentist appointment", "at" to at("09:00", 19)).copy(profile = PERSONAL)

    const val HOUR = 3_600_000L
}
