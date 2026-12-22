// The shapes the server's finance routes return (shared/finance/finance.ts, market.ts, world.ts, personal.ts). Only
// the fields the pages read; everything else is dropped.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncError {
    pub message: String,
    pub at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub base_currency: String,
    pub updated_at: i64,
    pub source: String,
    pub last_error: Option<SyncError>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Holding {
    pub account_id: String,
    pub symbol: String,
    pub name: String,
    pub currency: String,
    pub quantity: f64,
    pub cost_local: f64,
    pub value_local: f64,
    pub value_nok: Option<f64>,
    pub day: String,
    pub conid: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Txn {
    pub key: String,
    pub account_id: String,
    pub date: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub symbol: String,
    pub name: String,
    pub quantity: f64,
    pub price: f64,
    pub amount: f64,
    pub fee: f64,
    pub currency: String,
    pub amount_nok: Option<f64>,
    pub source: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Snapshot {
    pub account_id: String,
    pub day: String,
    pub value_nok: f64,
    pub twr: Option<f64>,
}

// GET /api/finance: the data plus whether a sync runs.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FinanceData {
    pub accounts: Vec<Account>,
    pub holdings: Vec<Holding>,
    pub txns: Vec<Txn>,
    pub snapshots: Vec<Snapshot>,
    pub syncing: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WatchEntry {
    pub symbol: String,
    pub name: String,
    pub conid: Option<i64>,
    pub exchange: String,
    pub sec_type: String,
    pub currency: String,
    pub added: String,
    pub source: String,
}

// What GET /api/finance/search finds at IB; POST /api/finance/watchlist takes it back.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hit {
    pub symbol: String,
    pub conid: i64,
    pub exchange: String,
    pub sec_type: String,
    pub name: String,
    pub currency: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Quote {
    pub symbol: String,
    pub last: Option<f64>,
    pub at: i64,
    pub day_abs: Option<f64>,
    pub day_pct: Option<f64>,
    pub ytd_pct: Option<f64>,
    pub high52: Option<f64>,
    pub low52: Option<f64>,
    pub div_yield: Option<f64>,
    pub hv: Option<f64>,
    pub iv: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Bar {
    pub day: String,
    pub close: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Earnings {
    pub symbol: String,
    pub next_date: Option<String>,
    pub kind: Option<String>,
    pub summary: String,
    pub at: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OptionSide {
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    pub iv: Option<f64>,
    pub delta: Option<f64>,
    pub theta: Option<f64>,
    pub break_even: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OptionSnap {
    pub symbol: String,
    pub expiry: String,
    pub strike: f64,
    pub call: OptionSide,
    pub put: OptionSide,
    pub at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Gauge {
    pub symbol: String,
    pub last: Option<f64>,
    pub day_abs: Option<f64>,
    pub at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MarketSync {
    pub last_run: i64,
    pub last_error: Option<SyncError>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SectorRow {
    pub name: String,
    pub weight: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Sectors {
    pub items: Vec<SectorRow>,
    pub at: i64,
}

// GET /api/finance/market: the market data plus 3 months of closes per symbol and whether a sync runs.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MarketData {
    pub watchlist: Vec<WatchEntry>,
    pub quotes: BTreeMap<String, Quote>,
    pub gauges: BTreeMap<String, Gauge>,
    pub earnings: BTreeMap<String, Earnings>,
    pub options: BTreeMap<String, OptionSnap>,
    pub sync: MarketSync,
    pub sectors: Option<Sectors>,
    pub closes: BTreeMap<String, Vec<Bar>>,
    pub syncing: bool,
}

// GET /api/finance/stock?symbol=
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StockPage {
    pub entry: WatchEntry,
    pub quote: Option<Quote>,
    pub bars: Vec<Bar>,
    pub earnings: Option<Earnings>,
    pub options: Option<OptionSnap>,
    pub watched: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Changes {
    pub day: Option<f64>,
    pub m1: Option<f64>,
    pub ytd: Option<f64>,
    pub y1: Option<f64>,
    pub y5: Option<f64>,
    pub y10: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Sparkline {
    pub closes: Vec<f64>,
    pub up: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorldRow {
    pub key: String,
    pub name: String,
    pub symbol: String,
    pub kind: String,
    pub country: String,
    pub currency: String,
    pub status: String,
    pub reason: Option<String>,
    pub via: Option<String>,
    pub label: Option<String>,
    pub last: Option<f64>,
    pub day_abs: Option<f64>,
    pub changes: Changes,
    pub day: Option<String>,
    pub stale: bool,
    pub at: Option<i64>,
    pub spark: Sparkline,
    pub cap: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorldSection {
    pub rows: Vec<WorldRow>,
    pub as_of: Option<i64>,
    pub error: Option<String>,
    // Regions carry their name, companies when their share counts date from.
    pub name: String,
    pub shares_as_of: String,
}

// GET /api/finance/world
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct WorldView {
    #[serde(rename = "macro")]
    pub macro_: WorldSection,
    pub regions: Vec<WorldSection>,
    pub companies: WorldSection,
    pub sectors: WorldSection,
    pub syncing: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorldQuote {
    pub last: Option<f64>,
    pub change: Option<f64>,
    pub prior_close: Option<f64>,
    pub at: i64,
}

// GET /api/finance/instrument?key=: a world row or an opened instrument, its quote and closes; `stock` for a share.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InstrumentPage {
    pub key: String,
    pub row: Option<WorldRow>,
    pub opened: Option<Value>,
    pub quote: Option<WorldQuote>,
    pub bars: Vec<Bar>,
    pub history_from: Option<String>,
    pub status: String,
    pub reason: Option<String>,
    pub loading: bool,
    pub stock: Option<StockPage>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Extra {
    pub label: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Payslip {
    pub month: String,
    pub pay_date: Option<String>,
    pub gross: Option<f64>,
    pub tax: Option<f64>,
    pub net: Option<f64>,
    pub extras: Vec<Extra>,
}

// A year's pay as the employer states it, which names no net.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Annual {
    pub year: i32,
    pub base: Option<f64>,
    pub holiday_pay: Option<f64>,
    pub overtime: Option<f64>,
    pub hourly: Option<f64>,
    pub tax: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CashAccount {
    pub id: String,
    pub name: String,
    pub bank: String,
    pub balance: f64,
    pub as_of: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Mortgage {
    pub property_value: Option<f64>,
    pub value_as_of: Option<String>,
    pub balance: Option<f64>,
    pub rate_pct: Option<f64>,
    pub term_years: Option<f64>,
    pub as_of: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BudgetLine {
    pub id: String,
    pub name: String,
    pub amount: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Budget {
    pub income: Option<f64>,
    pub lines: Vec<BudgetLine>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Pension {
    pub rate_pct: Option<f64>,
    pub balance: Option<f64>,
    pub as_of: Option<String>,
}

// The four parts of net worth on one day; the home counts without its loan.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct WorthDay {
    pub day: String,
    pub equity: f64,
    pub cash: f64,
    pub investments: f64,
    pub pension: f64,
}

impl WorthDay {
    pub fn total(&self) -> f64 {
        self.equity + self.cash + self.investments + self.pension
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PersonalData {
    pub payslips: Vec<Payslip>,
    pub annual: Vec<Annual>,
    pub cash: Vec<CashAccount>,
    pub mortgage: Mortgage,
    pub budget: Budget,
    pub pension: Pension,
    pub snapshots: Vec<WorthDay>,
}

// GET /api/finance/personal
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PersonalPage {
    pub data: PersonalData,
    pub investments: Option<f64>,
}
