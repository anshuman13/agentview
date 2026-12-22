package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadContextUsage
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

@Composable
internal fun ContextSheet(hub: Hub, session: SessionInfo?, onSheet: (Picker?) -> Unit) {
    val rowsToo = session?.capabilities?.can("contextUsage") ?: false
    LaunchedEffect(rowsToo) { if (rowsToo) hub.loadContextUsage() }
    val panel = contextPanel(if (rowsToo) session?.contextUsage else null, session?.context, session?.contextWindow)
        ?: return
    Sheet({ onSheet(null) }, "Context", padded = false, full = false, onBack = { onSheet(Picker.Settings) }) {
        Group {
            ListRow(
                panel.used.ifEmpty { panel.amount },
                panel.amount.takeIf { panel.used.isNotEmpty() },
                below = { ContextBar(panel) }
            )
            if (rowsToo && session?.contextUsage == null) {
                Hairline()
                ListRow("Reading the breakdown…", muted = true)
            }
            panel.rows.forEach { r ->
                Hairline(lead = !r.gap)
                ListRow(r.name, leading = {
                    Box(
                        Modifier.size(Tokens.gapXs * SWATCH_STEPS)
                            .background(toneOf(r), RoundedCornerShape(Tokens.gapXs))
                    )
                }, trailing = {
                    Text("${r.tokens}  ${r.share}", style = Type.body, color = av.fgMuted)
                }, compact = true)
            }
        }
        CompactRow(hub, session) { onSheet(null) }
    }
}

@Composable
private fun toneOf(r: ContextRow): Color {
    val c = av
    val charts = listOf(c.chart1, c.chart2, c.chart3, c.chart4, c.chart5, c.chart6)
    return r.tone?.let { charts[it % charts.size] } ?: if (r.kind == "buffer") c.fgMuted else c.border
}

@Composable
private fun ContextBar(panel: ContextPanel) {
    Row(
        Modifier.fillMaxWidth().padding(top = Tokens.sp2).height(Tokens.sp2)
            .clip(RoundedCornerShape(Tokens.gapXs)).background(av.border)
    ) {
        if (panel.rows.isEmpty()) {
            Box(Modifier.fillMaxWidth(panel.fill.toFloat()).fillMaxHeight().background(av.accentFill))
            return@Row
        }
        val used = panel.rows.filter { it.kind == "used" }
        val buffer = panel.rows.filter { it.kind == "buffer" }
        val part = @Composable { r: ContextRow ->
            Box(Modifier.weight(r.part.toFloat().coerceAtLeast(MIN_PART)).fillMaxHeight().background(toneOf(r)))
        }
        used.forEach { part(it) }
        val rest = 1f - (used + buffer).sumOf { it.part }.toFloat()
        if (rest > 0f) Spacer(Modifier.weight(rest))
        buffer.forEach { part(it) }
    }
}

@Composable
private fun CompactRow(hub: Hub, session: SessionInfo?, onClose: () -> Unit) {
    val compacting = session?.compacting == true
    val running = session?.running == true
    val idle = !compacting && !running && !hub.readOnly
    Group {
        ListRow(
            "Compact now",
            when {
                compacting -> "Compacting…"
                running -> "Compacts when this turn ends"
                else -> null
            },
            muted = !idle,
            onClick = {
                onClose()
                hub.submit("/compact", false) {}
            }.takeIf { idle }
        )
    }
}

private const val SWATCH_STEPS = 5
private const val MIN_PART = 0.0001f
