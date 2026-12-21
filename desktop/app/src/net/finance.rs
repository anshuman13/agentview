// The server's finance routes: the portfolio, market, world and personal data, a stock or instrument page, sync and
// the watchlist.
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::Value;

use super::Api;

const WAIT: Duration = Duration::from_secs(30);

impl Api {
    // GET a finance route into its shape.
    pub fn finance_get<T: DeserializeOwned>(&self, path: &str, query: &[(&str, &str)]) -> Result<T, String> {
        serde_json::from_value(self.json_call("GET", path, query, &Value::Null, WAIT)?).map_err(|e| e.to_string())
    }

    // POST /api/finance/sync (with `view=markets` for the world view): the message to show.
    pub fn finance_sync(&self, markets: bool) -> Result<String, String> {
        let q: &[(&str, &str)] = if markets { &[("view", "markets")] } else { &[] };
        let v = self.json_call("POST", "/api/finance/sync", q, &Value::Null, WAIT)?;
        Ok(v["message"].as_str().unwrap_or("Sync started").to_string())
    }

    // DELETE /api/finance/watchlist?symbol=
    pub fn finance_unwatch(&self, symbol: &str) -> Result<(), String> {
        self.json_call(
            "DELETE",
            "/api/finance/watchlist",
            &[("symbol", symbol)],
            &Value::Null,
            WAIT,
        )
        .map(|_| ())
    }
}
