package no.pradhan.agentview.nativeapp.ops

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.usage
import no.pradhan.agentview.nativeapp.net.providerIcon
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.BarChart
import no.pradhan.agentview.nativeapp.ui.BarRow
import no.pradhan.agentview.nativeapp.ui.ChartSeries
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.KeyValueItem
import no.pradhan.agentview.nativeapp.ui.KeyValueList
import no.pradhan.agentview.nativeapp.ui.LineChart
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.Meter
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.chartColor
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.PageBody

private const val USAGE_DAYS = 30
private const val CHART_WEEK = 5
private const val ACCOUNT_KEY = "usageAccount"

// Usage (web/src/ops/Usage.tsx): one account at a time, picked in a chip row (remembered, the first by default; no
// row with one account), with a Meter per limit, a 7-day line chart and a Tokens per day row to the day bars.
@Composable
fun UsageScreen(hub: Hub, onBack: () -> Unit) {
    val (load, reload) = rememberLoad("usage") { hub.usage(USAGE_DAYS) }
    val now = remember(load.data) { System.currentTimeMillis() }
    val accounts = load.data?.accounts ?: emptyList()
    var pick by remember { mutableStateOf(hub.prefs.getString(ACCOUNT_KEY, null)) }
    val shown = accounts.firstOrNull { it.account == pick } ?: accounts.firstOrNull()
    Column(Modifier.fillMaxSize()) {
        PageHeader("Usage", onBack) { IconBtn("refresh", "Refresh", reload) }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(load.error) }
                if (load.data == null) {
                    if (load.error.isEmpty()) {
                        item {
                            Loading(
                                "Loading usage…"
                            )
                        }
                    }
                } else if (accounts.isEmpty()) {
                    item {
                        EmptyState(
                            "No Claude accounts or Codex are signed in",
                            icon = "graph",
                            small = false
                        )
                    }
                }
                item { UsageLine(accounts, now) }
                if (shown != null) {
                    item(key = shown.account) {
                        ShownAccount(accounts, shown, now) {
                            pick = it
                            hub.prefs.edit().putString(ACCOUNT_KEY, it).apply()
                        }
                    }
                }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
}

// The picked account: the chip row when there is more than one, else its name as the section header, then its card.
@Composable
private fun ShownAccount(accounts: List<UsageAccount>, shown: UsageAccount, now: Long, onPick: (String) -> Unit) {
    if (accounts.size > 1) {
        ChipRow { accounts.forEach { a -> Chip(a.name, { onPick(a.account) }, on = a == shown) } }
    } else {
        SectionHeader(shown.name)
    }
    Column(Modifier.padding(top = Tokens.sp8), verticalArrangement = Arrangement.spacedBy(Tokens.sp16)) {
        AccountUsage(shown, now)
    }
}

@Composable
private fun AccountUsage(a: UsageAccount, now: Long) {
    var tokensOpen by remember(a.account) { mutableStateOf(false) }
    BackHandler(tokensOpen) { tokensOpen = false }
    if (tokensOpen) {
        TokensPage(a.days) { tokensOpen = false }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp16)) {
        Limits(limitRows(a.latest, now))
        Week(dayPeaks(a.series, now))
        SettingsRow("Tokens per day", onClick = { tokensOpen = true })
    }
}

@Composable
private fun Limits(rows: List<LimitRow>) {
    if (rows.isEmpty()) {
        EmptyState("No limits sampled yet")
        return
    }
    Column(Modifier.padding(horizontal = Tokens.listPad), verticalArrangement = Arrangement.spacedBy(Tokens.sp12)) {
        rows.forEach { Meter(it.label, it.pct.toDouble(), meta = it.text.ifEmpty { null }) }
    }
}

@Composable
private fun Week(peaks: UsagePeaks) {
    if (peaks.fiveHour.isEmpty() && peaks.week.isEmpty()) return
    SectionHeader("Last 7 days")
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
    val totals = remember(days) { tokenTotals(days) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        IconBtn("arrow-left", "Back", onBack)
        Text("Tokens per day, last ${days.size} days", style = Type.headline, color = av.fg)
    }
    KeyValueList(TOKEN_KINDS.map { KeyValueItem(TOKEN_LABEL[it].orEmpty(), tokens(totals[it] ?: 0)) })
    BarChart(
        days.reversed().map { BarRow(it.day, axisDay(it.day), TOKEN_KINDS.sumOf { k -> it.kind(k) }.toDouble()) },
        format = { tokens(it.toLong()) },
        label = barsSummary(days),
        plain = true
    )
}

// The usage line (web UsageStrip): for each account its provider icon and a Meter of the closer limit, warning from
// 95%, with "59% 4d 6h" as its amount; a long press lists every limit.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun UsageLine(accounts: List<UsageAccount>, now: Long, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) {
    val shown = accounts.filter { it.latest?.fiveHour != null || it.latest?.week != null }
    if (shown.isEmpty()) return
    Column(
        modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
    ) {
        shown.forEach { a ->
            val provider = if (a.account == CODEX) CODEX else null
            var menu by remember { mutableStateOf(false) }
            Row(
                Modifier.combinedClickable(onClick = { onClick?.invoke() }, onLongClick = { menu = true }),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
            ) {
                AvIcon(providerIcon(provider), tint = av.fgMuted)
                Meter(
                    a.name,
                    maxOf(a.latest?.fiveHour?.pct ?: 0.0, a.latest?.week?.pct ?: 0.0),
                    Modifier.weight(1f),
                    amount = stripText(a.latest, now),
                    near = USAGE_NEAR
                )
                Menu(menu, { menu = false }) { limitFacts(a.latest, now).forEach { MenuLabel(it) } }
            }
        }
    }
}

// "Account usage" on the Sessions tab: the usage line, read once per visit; a tap opens Usage.
@Composable
fun AccountUsageRow(hub: Hub, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val (load, _) = rememberLoad("usage-line") { hub.usage(1) }
    val accounts = load.data?.accounts.orEmpty()
    if (accounts.none { it.latest?.fiveHour != null || it.latest?.week != null }) return
    Column(modifier.clickable(onClickLabel = "Open Usage", onClick = onClick)) {
        SectionHeader("Account usage", caps = true)
        UsageLine(accounts, remember(load.data) { System.currentTimeMillis() }, onClick = onClick)
    }
}

private const val USAGE_NEAR = 0.95
private const val CODEX = "codex"
