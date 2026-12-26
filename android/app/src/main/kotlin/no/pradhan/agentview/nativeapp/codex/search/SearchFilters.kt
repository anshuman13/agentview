package no.pradhan.agentview.nativeapp.codex.search

import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import io.github.anshuman13.tilework.Chip
import io.github.anshuman13.tilework.ChoiceRow
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.profileLabel

private val SHOW_FILTERS = listOf(SearchShow.ALL, WORK, PERSONAL)

private fun showLabel(filter: String) = if (filter == SearchShow.ALL) "Work and personal" else profileLabel(filter)

// The work, personal or both that all of Mordin shows, and its change.
internal class SearchShow(val filter: String, val set: (String) -> Unit) {
    val profile get() = filter.takeIf { it != ALL }

    companion object {
        const val ALL = "all"
    }
}

// The filters that are on, each with what takes it off again.
private fun filtersOn(show: SearchShow, words: SearchWords): List<Pair<String, () -> Unit>> = buildList {
    show.profile?.let { add(profileLabel(it) to { show.set(SearchShow.ALL) }) }
    TASK_CHIPS.filter { (token, _) -> hasToken(words.query, token) }.forEach { (token, label) ->
        add(label to { words.toggle(token) })
    }
}

internal fun filtered(show: SearchShow, words: SearchWords) = filtersOn(show, words).isNotEmpty()

// The search field and the sheet with every filter behind its icon.
@Composable
internal fun SearchTop(show: SearchShow, words: SearchWords) {
    var filtering by remember { mutableStateOf(false) }
    SearchField(
        words.query,
        words::ask,
        "Search tasks, meetings and more",
        focus = true,
        filtered = filtered(show, words),
        onFilter = {
            filtering = true
        }
    )
    if (filtering) SearchFilterSheet(show, words) { filtering = false }
}

// The filters that are on lead the row of kinds; a tap takes one off.
@Composable
internal fun RowScope.FiltersOn(show: SearchShow, words: SearchWords) =
    filtersOn(show, words).forEach { (label, clear) ->
        Chip(label, clear, on = true, trailingIcon = "close", trailingLabel = "Clear")
    }

@Composable
internal fun SearchFilterSheet(show: SearchShow, words: SearchWords, onDismiss: () -> Unit) =
    Sheet(onDismiss, "Show", padded = false, full = false) {
        SHOW_FILTERS.forEach { f ->
            ChoiceRow(showLabel(f), checked = f == show.filter, onClick = {
                onDismiss()
                show.set(f)
            })
        }
        SectionHeader("Tasks")
        TASK_CHIPS.forEach { (token, label) ->
            ChoiceRow(label, checked = hasToken(words.query, token), onClick = {
                onDismiss()
                words.toggle(token)
            })
        }
    }
