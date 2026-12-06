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

// The per-device Linear / Log price scale (web's av.finance.scale), linear unless "log" was picked.
const val SCALE_PREF = "av.finance.scale"

class ScalePref(private val kv: KeyValue) {
    private val state = MutableStateFlow(kv.get(SCALE_PREF) == "log")
    val log: StateFlow<Boolean> = state

    fun set(on: Boolean) {
        kv.put(SCALE_PREF, if (on) "log" else null)
        state.value = on
    }
}

// The per-device Heatmap / Table choice for Biggest companies (web's av.finance.companies), heatmap unless "table" was
// picked.
const val COMPANIES_PREF = "av.finance.companies"

class CompaniesPref(private val kv: KeyValue) {
    private val state = MutableStateFlow(if (kv.get(COMPANIES_PREF) == "table") "table" else "heatmap")
    val view: StateFlow<String> = state

    fun set(v: String) {
        kv.put(COMPANIES_PREF, if (v == "table") "table" else null)
        state.value = if (v == "table") "table" else "heatmap"
    }
}
