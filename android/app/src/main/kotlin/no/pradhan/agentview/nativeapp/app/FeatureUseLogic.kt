package no.pradhan.agentview.nativeapp.app

import java.time.LocalDate

// shared/workspace/featureUse.ts: the catalogue and the never used and used split, without the palette helper (the phone has no palette).
class Feature(val id: String, val label: String, val kind: String, val hideable: Boolean)

// split7 and split30 count the same uses as n7 and n30 by device; empty when the reply has no device counts.
class UsedFeature(
    val feature: Feature,
    val n7: Int,
    val n30: Int,
    val last: String,
    val split7: Map<String, Int> = emptyMap(),
    val split30: Map<String, Int> = emptyMap()
)

class FeatureRows(val never: List<Feature>, val used: List<UsedFeature>)

private fun make(kind: String, hideable: (String) -> Boolean, vararg rows: Pair<String, String>) = rows.map { (id, label) ->
    Feature(
        "$kind:$id",
        label,
        kind,
        hideable(id)
    )
}

private val PALETTE = make(
    "palette",
    { true },
    "view:explorer" to "Show Explorer", "view:changes" to "Show Source Control", "view:github" to "Show Pull Requests", "view:chats" to "Show Sessions", "view:sessions" to "Show Workspace",
    "tab:chat" to "Tab: Chat", "tab:code" to "Tab: Files", "tab:term" to "Tab: Terminal", "tab:browser" to "Tab: Browser", "tab:agents" to "Tab: Agents",
    "codex:today" to "Codex: Overview", "codex:tasks" to "Codex: Tasks", "codex:meetings" to "Codex: Meetings", "codex:jobs" to "Codex: Jobs", "codex:wiki" to "Codex: Wiki", "codex:summary" to "Codex: Slack summary", "codex:goals" to "Codex: All goals", "codex:search" to "Codex: Search", "codex:newtask" to "Codex: New task",
    "terminal" to "Toggle Terminal", "switchEditor" to "Switch File and Browser", "toggleSidebar" to "Toggle Left Sidebar", "toggleChat" to "Toggle Chat", "file" to "Go to File", "repo" to "Open Repository",
    "forkChat" to "Fork Chat", "compact" to "Compact Context", "review" to "Toggle Review Changes", "spec" to "Start with a spec", "stop" to "Stop the Agent",
    "theme" to "Toggle Theme", "notify" to "Toggle Notifications", "shortcuts" to "Keyboard shortcuts", "phone" to "Open on Phone", "restart" to "Restart Server When Agents Are Idle",
    "model" to "Pick a model", "effort" to "Pick an effort", "mode" to "Pick a permission mode", "newChat" to "New chat", "open" to "Open a chat, task, meeting or wiki page",
)

val FEATURES: List<Feature> =
    make("page", {
        it != "settings"
    }, "deploy" to "Deploy", "mcp" to "MCP Servers", "sketches" to "Sketches", "travel" to "Travel", "finance" to "Finance", "usage" to "Usage", "settings" to "Settings") +
        make("tab", { false }, "codex" to "Codex", "chat" to "Chat", "sessions" to "Sessions") +
        make("list", {
            false
        }, "overview" to "Overview", "tasks" to "Tasks", "meetings" to "Meetings", "jobs" to "Jobs", "wiki" to "Wiki") +
        PALETTE +
        make("sheet", { false }, "needsYou" to "Needs you", "more" to "More") +
        make("more", {
            true
        }, "files" to "Files", "browser" to "Browser", "terminal" to "Terminal", "changes" to "Source Control", "github" to "Pull Requests") +
        make("action", {
            false
        }, "approveRun" to "Approve a run", "startTask" to "Start a spec task", "buildAll" to "Build all tasks of a spec")

private val FEATURE_BY_ID = FEATURES.associateBy { it.id }

fun shownFeature(id: String, hidden: Collection<String>) = id !in hidden

// Recording needs the setting on, a writable app and an id the server knows.
fun shouldTrack(on: Boolean, readOnly: Boolean, id: String) = on && !readOnly && id in FEATURE_BY_ID

private fun dayNumber(day: String) = LocalDate.parse(day).toEpochDay()

private fun plus(into: Map<String, Int>, from: Map<String, Int>?) =
    (from ?: emptyMap()).entries.filter { it.value > 0 }.fold(into) { m, (k, n) -> m + (k to (m[k] ?: 0) + n) }

// One day's count added to a row, into the 7 and 30 day sums the day falls in.
private fun UsedFeature.plus(day: String, age: Long, n: Int, split: Map<String, Int>?) = UsedFeature(
    feature,
    n7 + if (age < 7) n else 0,
    n30 + if (age < 30) n else 0,
    maxOf(last, day),
    if (age < 7) plus(split7, split) else split7,
    if (age < 30) plus(split30, split) else split30
)

// Features with no count in the kept days, and the rest by uses in the last window days (fewest first), then by label.
fun featureRows(
    days: Map<String, Map<String, Int>>,
    today: String,
    window: Int,
    clients: Map<String, Map<String, Map<String, Int>>> = emptyMap()
): FeatureRows {
    val rows = LinkedHashMap<String, UsedFeature>()
    val at = dayNumber(today)
    for ((day, counts) in days) {
        val age = at - dayNumber(day)
        for ((id, n) in counts) {
            val f = FEATURE_BY_ID[id] ?: continue
            if (n <= 0) continue
            rows[id] = (rows[id] ?: UsedFeature(f, 0, 0, day)).plus(day, age, n, clients[day]?.get(id))
        }
    }
    val count = { r: UsedFeature -> if (window == 7) r.n7 else r.n30 }
    return FeatureRows(
        FEATURES.filter { it.id !in rows }.sortedBy { it.label },
        rows.values.sortedWith(compareBy<UsedFeature> { count(it) }.thenBy { it.feature.label }),
    )
}

// "phone 60, desktop 37": devices with uses, most first, ties by name, unknown last; empty with no device counts.
fun splitText(split: Map<String, Int>) = split.entries.filter { it.value > 0 }
    .sortedWith(
        compareBy<Map.Entry<String, Int>> { it.key == "unknown" }.thenByDescending { it.value }.thenBy { it.key }
    )
    .joinToString(", ") { "${it.key} ${it.value}" }

fun lastUsed(day: String, today: String) = (dayNumber(today) - dayNumber(day)).let {
    if (it == 0L) "today" else "${it}d ago"
}
