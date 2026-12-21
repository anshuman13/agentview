// The server's finance routes: the portfolio, market, world and personal data, a stock or instrument page, sync and
// the watchlist.
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::Value;

use super::Api;

const WAIT: Duration = Duration::from_secs(30);

impl Api {
    fn finance_call(&self, method: &str, path: &str, query: &[(&str, &str)]) -> Result<Value, String> {
        let url = self.url(path, query);
        let sent = match method {
            "POST" => self
                .agent
                .post(&url)
                .config()
                .http_status_as_error(false)
                .timeout_global(Some(WAIT))
                .build()
                .header("content-type", "application/json")
                .send("{}"),
            "DELETE" => self
                .agent
                .delete(&url)
                .config()
                .http_status_as_error(false)
                .timeout_global(Some(WAIT))
                .build()
                .call(),
            _ => self
                .agent
                .get(&url)
                .config()
                .http_status_as_error(false)
                .timeout_global(Some(WAIT))
                .build()
                .call(),
        };
        let mut r = sent.map_err(|e| e.to_string())?;
        let status = r.status().as_u16();
        let text = r
            .body_mut()
            .with_config()
            .limit(64 << 20)
            .read_to_string()
            .map_err(|e| e.to_string())?;
        let v: Value = serde_json::from_str(&text).unwrap_or_default();
        if status >= 400 {
            return Err(v["error"]
                .as_str()
                .map_or_else(|| format!("Server returned HTTP {status}"), str::to_owned));
        }
        Ok(v)
    }

    // GET a finance route into its shape.
    pub fn finance_get<T: DeserializeOwned>(&self, path: &str, query: &[(&str, &str)]) -> Result<T, String> {
        serde_json::from_value(self.finance_call("GET", path, query)?).map_err(|e| e.to_string())
    }

    // POST /api/finance/sync (with `view=markets` for the world view): the message to show.
    pub fn finance_sync(&self, markets: bool) -> Result<String, String> {
        let q: &[(&str, &str)] = if markets { &[("view", "markets")] } else { &[] };
        let v = self.finance_call("POST", "/api/finance/sync", q)?;
        Ok(v["message"].as_str().unwrap_or("Sync started").to_string())
    }

    // DELETE /api/finance/watchlist?symbol=
    pub fn finance_unwatch(&self, symbol: &str) -> Result<(), String> {
        self.finance_call("DELETE", "/api/finance/watchlist", &[("symbol", symbol)])
            .map(|_| ())
    }
}
