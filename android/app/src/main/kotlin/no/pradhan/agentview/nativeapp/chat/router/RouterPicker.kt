package no.pradhan.agentview.nativeapp.chat.router

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SettingsRow
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub

private const val ROWS = 5

// How many more rows a tap adds: a search can match hundreds and the list is not lazy, because it is also in a sheet.
private const val MORE_ROWS = 20

// The model of one chat. current is its id, or null for the one new chats use; onUse gets the route to send, after
// "Use it" when the model can cost money.
@Composable
fun RouterPicker(hub: Hub, current: String?, onUse: (String) -> Unit, modifier: Modifier = Modifier) {
    val router = rememberRouter(hub, fresh = false)
    val view = router.view
    Column(modifier) {
        router.failed?.let { if (view != null) HintLine(it, error = true) }
        if (view == null) {
            NoModels(router)
        } else {
            RouterModels(
                router,
                view,
                current ?: view.selection?.id,
                "This chat only",
                enabled = !hub.readOnly,
                onUse = { onUse(routeOf(it)) }
            )
        }
    }
}

@Composable
internal fun NoModels(router: RouterState) {
    val why = router.failed
    if (why == null) Loading("Reading the models") else ErrorState(why, small = true, onRetry = { router.read(true) })
}

// The picker's lists: a search, the model in use under heading, the starred ones and the popular ones. A tap uses a
// model and a long press opens its sheet.
@Composable
internal fun RouterModels(
    router: RouterState,
    view: RouterView,
    current: String?,
    heading: String,
    enabled: Boolean,
    onUse: (RouterModel) -> Unit,
    modifier: Modifier = Modifier
) {
    var query by remember { mutableStateOf("") }
    var asked by remember { mutableStateOf<RouterModel?>(null) }
    var opened by remember { mutableStateOf<RouterModel?>(null) }
    val models = view.catalog.models
    // The server takes no model from a list it could not refresh.
    val can = enabled && !view.catalog.stale
    fun pick(m: RouterModel) {
        if (asksFirst(m)) asked = m else onUse(m)
    }
    val rows = ModelRows(
        current,
        view.favorites.toSet(),
        onPick = { m: RouterModel -> pick(m) }.takeIf { can },
        onOpen = { opened = it },
        onStar = { id: String, on: Boolean -> router.star(id, on) }.takeIf { enabled }
    )
    Column(modifier) {
        val count = remember(models) { listed(models).size }
        SearchField(query, { query = it }, if (count == 0) "Search models" else "Search $count models")
        if (view.catalog.stale) HintLine("The list may be old. Pull down or open this again to pick a model.")
        if (query.isBlank()) {
            ModelLists(rows, view, heading)
        } else {
            FoundModels(rows, searched(models, query), query)
        }
    }
    asked?.let { m ->
        PaidSheet(m, { asked = null }) {
            asked = null
            onUse(m)
        }
    }
    opened?.let { m -> ModelSheet(m, m.id in rows.starred, rows.onStar) { opened = null } }
}

// What every row of the lists needs. onPick and onStar are null when nothing can be changed.
private class ModelRows(
    val current: String?,
    val starred: Set<String>,
    val onPick: ((RouterModel) -> Unit)?,
    val onOpen: (RouterModel) -> Unit,
    val onStar: ((String, Boolean) -> Unit)?
)

@Composable
private fun ModelLists(rows: ModelRows, view: RouterView, heading: String) {
    val models = view.catalog.models
    val current = rows.current
    val starred = view.favorites.filter { it != current && !isBatch(it) }.map { modelOf(models, it) }
    val shown = view.favorites.toSet() + setOfNotNull(current)
    val top = remember(models, shown) { popular(models, shown) }
    Column {
        if (current != null) ModelGroup(rows, heading, listOf(modelOf(models, current)))
        ModelGroup(rows, "Starred", starred)
        ModelGroup(rows, "Popular", top)
    }
}

@Composable
private fun FoundModels(rows: ModelRows, found: List<RouterModel>, query: String) {
    if (found.isEmpty()) EmptyState("No model named \"${query.trim()}\"") else ModelGroup(rows, "Models", found, query)
}

@Composable
private fun ModelGroup(rows: ModelRows, title: String, models: List<RouterModel>, key: String = title) {
    var limit by remember(key) { mutableIntStateOf(ROWS) }
    if (models.isEmpty()) return
    Column {
        SectionHeader(title)
        models.take(limit).forEach { ModelRow(rows, it) }
        val more = minOf(models.size - limit, MORE_ROWS)
        if (more > 0) MoreRow("Show $more more", { limit += MORE_ROWS }, start = Tokens.listPad)
    }
}

@Composable
private fun ModelRow(rows: ModelRows, model: RouterModel) {
    val current = model.id == rows.current
    val starred = model.id in rows.starred
    val check: @Composable RowScope.() -> Unit = { TileworkIcon("check", "In use", Tokens.icon, tint = palette.fg) }
    // A long press cannot be found by touch, so TalkBack offers both of its uses.
    val spoken = listOfNotNull(
        CustomAccessibilityAction("Details") {
            rows.onOpen(model)
            true
        },
        rows.onStar?.let { star ->
            CustomAccessibilityAction(if (starred) "Remove star" else "Star") {
                star(model.id, !starred)
                true
            }
        }
    )
    ListRow(
        modelName(model.id),
        modelLine(model, current),
        trailing = check.takeIf { current },
        dense = true,
        muted = rows.onPick == null,
        modifier = Modifier.semantics { customActions = spoken },
        onClick = { if (!current) rows.onPick?.invoke(model) },
        onLongClick = { rows.onOpen(model) }
    )
}

// A model that can cost money is used only from here.
@Composable
private fun PaidSheet(model: RouterModel, onDismiss: () -> Unit, onUse: () -> Unit) =
    Sheet(onDismiss, "Use ${modelName(model.id)}?", full = false) {
        Text(priceText(model), style = Type.body, color = palette.fg)
        ButtonRow(Modifier.padding(top = Tokens.sp8)) {
            Button("Cancel", onDismiss)
            Button("Use it", onUse, variant = ButtonVariant.Filled)
        }
    }

// The only place that shows a model's id.
@Composable
private fun ModelSheet(
    model: RouterModel,
    starred: Boolean,
    onStar: ((String, Boolean) -> Unit)?,
    onDismiss: () -> Unit
) = Sheet(onDismiss, modelName(model.id), padded = false, full = false) {
    SettingsRow("ID", value = model.id)
    SettingsRow("Context", value = contextText(model.context))
    SettingsRow("A million tokens", value = shortPrice(model))
    SettingsRow("Tools", value = if (model.tools) "Yes" else "No")
    if (onStar != null) {
        ButtonRow {
            Button(if (starred) "Remove star" else "Star", {
                onDismiss()
                onStar(model.id, !starred)
            }, fill = true)
        }
    }
}
