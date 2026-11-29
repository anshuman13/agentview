package no.pradhan.agentview.nativeapp.finance

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import no.pradhan.agentview.nativeapp.net.KeyValue

// The per-device hide switch for everything personal on Finance (web's usePortfolioShown); a new install starts hidden.
class PortfolioPref(private val kv: KeyValue) {
    private val state = MutableStateFlow(portfolioShown(kv.get(PORTFOLIO_PREF)))
    val shown: StateFlow<Boolean> = state

    fun set(on: Boolean) {
        kv.put(PORTFOLIO_PREF, if (on) "shown" else null)
        state.value = on
    }
}
