package no.pradhan.agentview.nativeapp.finance

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.ErrorHint
import no.pradhan.agentview.nativeapp.workspace.PageBody

// Finance (web/src/finance/Finance.tsx): the IB portfolio in NOK.
@Composable
fun FinanceScreen(hub: Hub, onBack: () -> Unit) {
    val (load, reload) = rememberLoad("finance") { parseFinance(hub.api.get("/api/finance")) }
    val data = load.data
    Column(Modifier.fillMaxSize()) {
        PageHeader("Finance", onBack) { IconBtn("refresh", "Refresh", reload) }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                item { ErrorHint(load.error) }
                if (data == null) { if (load.error.isEmpty()) item { Loading("Loading finance…") } }
                else if (data.accounts.isEmpty()) item { EmptyState("No accounts yet", icon = "graph-line", small = false) }
            }
        }
    }
}
