package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.plural

// What the page of a running build lists, and in which order.

// Tasks of one part that were finished since you last looked. works: what you can do now.
data class NewPart(val part: BuildPart, val screen: BuildScreen?, val works: List<String>, val at: Long)

fun finishedAt(t: BuildTask): Long? = t.tries.lastOrNull { it.result == "done" }?.end?.takeIf { t.state == "done" }

// The part finished last comes first. Its screen is one these tasks changed, with a real picture when there is one.
fun newSince(b: EngineBuild, since: Long): List<NewPart> = b.parts.mapNotNull { part ->
    val fresh = tasksOf(b, part).mapNotNull { t -> finishedAt(t)?.takeIf { it > since }?.let { it to t } }
        .sortedByDescending { it.first }
    if (fresh.isEmpty()) return@mapNotNull null
    val numbers = fresh.map { it.second.n }.toSet()
    val screens = b.screens.filter { s -> s.tasks.any { it in numbers } }
    val works = fresh.mapNotNull { it.second.works }.ifEmpty { fresh.map { plainTitle(it.second.text) } }
    NewPart(part, screens.firstOrNull { it.real != null } ?: screens.firstOrNull(), works, fresh.first().first)
}.sortedByDescending { it.at }

fun tasksOf(b: EngineBuild, part: BuildPart): List<BuildTask> =
    part.tasks.mapNotNull { n -> b.tasks.firstOrNull { it.n == n } }

private val ACTIVE = setOf("building", "ready", "merging", "checking")
private val OVER = setOf("done", "aside")

fun isActive(t: BuildTask) = t.state in ACTIVE

enum class PartGroup(val label: String) { Building("Being built"), Next("Next"), Done("Done") }

private fun groupOf(tasks: List<BuildTask>) = when {
    tasks.any { isActive(it) || it.state == "blocked" } -> PartGroup.Building
    tasks.all { it.state in OVER } -> PartGroup.Done
    else -> PartGroup.Next
}

// Every part in one group. One that is new already and done has no second row.
fun partGroups(b: EngineBuild, new: List<NewPart>): List<Pair<PartGroup, List<BuildPart>>> {
    val told = new.map { it.part.id }.toSet()
    val groups = b.parts.groupBy { groupOf(tasksOf(b, it)) }
    return PartGroup.entries.mapNotNull { group ->
        val parts = groups[group].orEmpty().filter { group != PartGroup.Done || it.id !in told }
        if (parts.isEmpty()) null else group to parts
    }
}

// What is being done in a part, or how far it is.
fun partLine(tasks: List<BuildTask>): String {
    val active = tasks.filter(::isActive)
    val first = active.firstOrNull { it.state == "building" } ?: active.firstOrNull()
    val done = tasks.count { it.state == "done" }
    val aside = tasks.count { it.state == "aside" }
    return when {
        first != null -> listOfNotNull(
            plainTitle(first.text),
            taskWord(first.state).takeIf { first.state != "building" },
            "${active.size - 1} more".takeIf { active.size > 1 }
        ).joinToString(" \u00b7 ")
        done == 0 && aside == 0 -> tasks.firstOrNull { it.state == "waiting" }?.why ?: plural(tasks.size, "task")
        aside > 0 -> "$done of ${plural(tasks.size, "task")} done, $aside set aside"
        else -> "$done of ${plural(tasks.size, "task")} done"
    }
}

// Since when the longest running agent of a part works.
fun workingSince(tasks: List<BuildTask>): Long? =
    tasks.filter { it.state == "building" }.mapNotNull { t -> t.tries.lastOrNull()?.takeIf { it.end == null }?.start }
        .minOrNull()
