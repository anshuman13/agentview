package no.pradhan.agentview.nativeapp.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.featureUseCounts
import no.pradhan.agentview.nativeapp.app.hub.setHiddenFeatures
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LocalFlatGroups
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.SNACK_MS
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.SnackHost
import no.pradhan.agentview.nativeapp.ui.ToastResult
import no.pradhan.agentview.nativeapp.ui.ToastState
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.rememberShowSnack
import java.time.LocalDate

private const val SHOWN = 5

private fun kindLabel(f: Feature) = f.kind.replaceFirstChar { it.uppercase() }

// "97 times · today"; the kind and the devices ("phone 60, desktop 37") sit in the long-press menu.
private fun usedMeta(u: UsedFeature, span: Int, today: String) =
    "${plural(if (span == 7) u.n7 else u.n30, "time")} · ${lastUsed(u.last, today)}"

private fun usedFacts(u: UsedFeature, span: Int) =
    listOf(kindLabel(u.feature), splitText(if (span == 7) u.split7 else u.split30)).filter { it.isNotEmpty() }

// The facts as labels over the Hide or Show item.
private fun withFacts(
    facts: List<String>,
    menu: (@Composable ColumnScope.(() -> Unit) -> Unit)?
): (@Composable ColumnScope.(() -> Unit) -> Unit)? = if (facts.isEmpty()) {
    menu
} else {
    { close ->
        facts.forEach { MenuLabel(it) }
        if (menu != null) {
            MenuSeparator()
            menu(close)
        }
    }
}

@Composable
private fun <T> FeatureSection(
    label: String,
    rows: List<T>,
    title: (T) -> String,
    meta: (T) -> String,
    menu: (T) -> (@Composable ColumnScope.(() -> Unit) -> Unit)?
) {
    var all by remember { mutableStateOf(false) }
    SectionHeader(label, rows.size.toString())
    CompositionLocalProvider(LocalFlatGroups provides true) {
        Group {
            (if (all) rows else rows.take(SHOWN)).forEachIndexed { i, r ->
                if (i > 0) Hairline()
                ListRow(title(r), meta(r), menu = menu(r))
            }
        }
    }
    if (!all && rows.size > SHOWN) {
        ShowAll(rows.size, { all = true })
    }
}

// Every feature the Mac has counted (web FeatureUseSheet), split into never used and used, for the last 7 or 30 days; hidden features are listed apart.
@Composable
fun FeatureUseSheet(hub: Hub, onDismiss: () -> Unit) {
    val (load, reload) = rememberLoad { hub.featureUseCounts() }
    val use = load.data
    var span by remember { mutableStateOf(30) }
    val on by hub.featureUse.collectAsStateWithLifecycle()
    val hidden by hub.hiddenFeatures.collectAsStateWithLifecycle()
    val snackState = remember { ToastState() }
    val scope = rememberCoroutineScope()
    val show = rememberShowSnack(snackState)
    val snack = { text: String, undo: (() -> Unit)? ->
        scope.launch {
            if (show(text, if (undo != null) "Undo" else null, SNACK_MS) == ToastResult.ActionPerformed) undo?.invoke()
        }
        Unit
    }
    val today = LocalDate.now().toString()
    Sheet(onDismiss, "Feature use", padded = false) {
        SnackHost(snackState)
        if (on) {
            Row(
                Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                listOf(7, 30).forEach { n -> Chip("$n days", { span = n }, on = span == n) }
            }
        }
        if (use == null && load.error.isNotEmpty()) {
            EmptyState("Could not load feature use", load.error, action = {
                Button("Retry", reload, size = ButtonSize.Sm)
            })
        }
        use?.let { d ->
            val rows = remember(d, span) { featureRows(d.days, today, span, d.clients) }
            val usedMeta = { u: UsedFeature -> usedMeta(u, span, today) }
            val menu: (Feature) -> (@Composable ColumnScope.(() -> Unit) -> Unit)? = { f ->
                val isHidden = f.id in hidden
                if (!f.hideable) {
                    null
                } else {
                    { close ->
                        MenuItem(if (isHidden) "Show" else "Hide", if (isHidden) "eye" else "eye-closed", {
                            close()
                            hub.setHiddenFeatures(
                                if (isHidden) hidden - f.id else hidden + f.id,
                                "${f.label} ${if (isHidden) "shown" else "hidden"}",
                                hidden,
                                snack
                            )
                        }, enabled = !hub.readOnly)
                    }
                }
            }
            if (on) {
                FeatureSection(
                    "Never used",
                    rows.never.filter { it.id !in hidden },
                    { it.label },
                    { kindLabel(it) }
                ) { withFacts(listOf(kindLabel(it)), menu(it)) }
                FeatureSection(
                    "Used",
                    rows.used.filter {
                        it.feature.id !in hidden
                    },
                    { it.feature.label },
                    usedMeta
                ) { withFacts(usedFacts(it, span), menu(it.feature)) }
            }
            val hiddenRows = (rows.used.map { it.feature } + rows.never).filter { it.id in hidden }
            if (hiddenRows.isNotEmpty()) {
                FeatureSection("Hidden", hiddenRows, {
                    it.label
                }, { f -> rows.used.find { it.feature.id == f.id }?.let(usedMeta) ?: kindLabel(f) }) { f ->
                    withFacts(rows.used.find { it.feature.id == f.id }?.let { usedFacts(it, span) }.orEmpty(), menu(f))
                }
            }
        }
    }
}
