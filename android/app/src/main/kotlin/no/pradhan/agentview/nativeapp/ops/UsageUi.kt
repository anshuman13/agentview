package no.pradhan.agentview.nativeapp.ops

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.usage
import no.pradhan.agentview.nativeapp.ui.BarChart
import no.pradhan.agentview.nativeapp.ui.BarRow
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.KeyValueItem
import no.pradhan.agentview.nativeapp.ui.KeyValueList
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.Meter
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.Hint
import no.pradhan.agentview.nativeapp.workspace.LoadState
import no.pradhan.agentview.nativeapp.workspace.PageBody

private const val USAGE_DAYS = 30
private const val CHART_WEEK = 5
private const val ACCOUNT_KEY = "usageAccount"

// Usage: one account at a time, picked in a chip row (remembered, the first by default; no row with one account), with
// a Meter per limit, a 7-day line chart and a Tokens per day row to the page of the day bars.
@Composable
fun UsageScreen(hub: Hub, onBack: () -> Unit) {
    val (load, reload) = rememberLoad("usage") { hub.usage(USAGE_DAYS) }
    val now = remember(load.data) { System.currentTimeMillis() }
    val accounts = load.data?.accounts.orEmpty()
    var pick by remember { mutableStateOf(hub.prefs.getString(ACCOUNT_KEY, null)) }
    val shown = accounts.firstOrNull { it.account == pick } ?: accounts.firstOrNull()
    var tokensOpen by rememberSaveable { mutableStateOf(false) }
    if (tokensOpen && shown != null) return TokensPage(shown.days) { tokensOpen = false }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Usage", onBack) { IconBtn("refresh", "Refresh", reload) }
        PageBody {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                LoadState("the usage", load, reload)
                if (load.data?.accounts?.isEmpty() == true) EmptyState("No accounts are signed in", small = false)
                if (accounts.size > 1) {
                    AccountChips(accounts, shown) {
                        pick = it
                        hub.prefs.edit().putString(ACCOUNT_KEY, it).apply()
                    }
                }
                if (shown != null) AccountUsage(shown, now) { tokensOpen = true }
                Spacer(Modifier.padding(bottom = Tokens.sp16))
            }
        }
    }
}

@Composable
private fun AccountChips(accounts: List<UsageAccount>, shown: UsageAccount?, onPick: (String) -> Unit) = ChipRow {
    accounts.forEach { a -> Chip(a.name, { onPick(a.account) }, on = a == shown) }
}

@Composable
private fun AccountUsage(a: UsageAccount, now: Long, onTokens: () -> Unit) = Column {
    Limits(limitRows(a.latest, now).filter { it.text != OFF })
    Week(dayPeaks(a.series, now))
    SettingsRow("Tokens per day", onClick = onTokens)
}

@Composable
private fun Limits(rows: List<LimitRow>) {
    if (rows.isEmpty()) return Hint("No limits sampled yet")
    Column(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp12)
    ) {
        rows.forEach { Meter(it.label, it.pct.toDouble(), meta = it.text.ifEmpty { null }) }
    }
}

@Composable
private fun Week(peaks: UsagePeaks) {
    if (peaks.fiveHour.isEmpty() && peaks.week.isEmpty()) return
    GroupHeading("Last 7 days")
    Column(Modifier.padding(horizontal = Tokens.listPad)) {
        LineChart(
            listOf(
                ChartSeries("five", "5-hour", chartColor(0), peaks.fiveHour),
                ChartSeries("week", "Weekly", chartColor(CHART_WEEK), peaks.week)
            ),
            format = { "${Math.round(it)}%" },
            label = "Highest 5-hour and weekly use per day over the last 7 days",
            baseline = 0.0
        )
    }
}

@Composable
private fun TokensPage(days: List<UsageDay>, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    val totals = remember(days) { tokenTotals(days) }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Tokens per day", onBack)
        PageBody {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                GroupHeading("Last ${plural(days.size, "day")}")
                KeyValueList(TOKEN_KINDS.map { KeyValueItem(TOKEN_LABEL[it].orEmpty(), tokens(totals[it] ?: 0)) })
                Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp8)) {
                    BarChart(
                        days.reversed().map { d ->
                            BarRow(d.day, axisDay(d.day), TOKEN_KINDS.sumOf { k -> d.kind(k) }.toDouble())
                        },
                        format = { tokens(it.toLong()) },
                        label = barsSummary(days),
                        plain = true
                    )
                }
                Spacer(Modifier.padding(bottom = Tokens.sp16))
            }
        }
    }
}

// The line Sessions shows from 80% of a limit; null below that and while it is not known.
@Composable
internal fun rememberNearLimit(hub: Hub): String? {
    val (load, _) = rememberLoad("usage-line") { hub.usage(1) }
    return remember(load.data) { nearLimit(load.data?.accounts.orEmpty(), System.currentTimeMillis()) }
}
