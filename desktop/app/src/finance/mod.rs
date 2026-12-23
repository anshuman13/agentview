// Finance: Overview (net worth, with Home, Cash, Income, Budget and Pension behind it), Portfolio (its value line,
// holdings and allocation, with returns, transactions, dividends and accounts behind it), Watchlist, Markets (macro,
// indexes, companies, movers, sectors) and a stock or instrument page over the view it was opened from. Data comes from
// the server's finance routes; the eye hides everything personal.
mod allocation;
pub mod data;
mod detail;
mod dividends;
mod edit;
mod find;
mod holdings;
mod home_loan;
pub mod market;
mod markets;
mod overview;
pub mod page;
mod personal;
pub mod personal_rules;
mod portfolio;
mod returns;
pub mod rules;
pub mod table;
#[cfg(test)]
mod tests;
mod transactions;
pub(crate) mod view;
mod watchlist;
pub mod world;

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::hub::wiki::AskChat;
use crate::net::Api;
use crate::shell::history::{PageScroll, Spot, Top};
use crate::shell::wake::{self, Scope};
use crate::sidebar::Page;
use crate::theme::chart;
use crate::time::now_ms;
use data::{Bar, FinanceData, InstrumentPage, MarketData, PersonalPage, StockPage, WorldView};
use rules::TxnFilter;
use table::Sort;

actions!(finance, [Back]);

const CONTEXT: &str = "Finance";
const FILE: &str = "gpui-finance.json";
// What the server takes.
const MAX_STATEMENT: u64 = 20_000_000;

pub fn init(cx: &mut App) {
    cx.bind_keys([KeyBinding::new("escape", Back, Some(CONTEXT))]);
    chart::init(cx);
}

// Sends one statement file, and says what came of it.
fn send_statement(api: &Api, path: &Path) -> String {
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    let read = || -> std::io::Result<Vec<u8>> {
        if std::fs::metadata(path)?.len() > MAX_STATEMENT {
            return Err(std::io::Error::other("larger than 20 MB"));
        }
        std::fs::read(path)
    };
    let sent = read()
        .map_err(|e| e.to_string())
        .and_then(|csv| api.finance_upload(&name, &csv));
    format!("{name}: {}", sent.unwrap_or_else(|e| e))
}

// One route's data, its error and whether a fetch runs.
pub struct Load<T> {
    pub data: Option<T>,
    pub error: Option<String>,
    pub busy: bool,
}

impl<T> Default for Load<T> {
    fn default() -> Self {
        Self {
            data: None,
            error: None,
            busy: false,
        }
    }
}

// The per-device choices kept across launches, as web's local storage keys.
#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Prefs {
    shown: bool,
    // The last tab.
    view: String,
    // The region whose indexes show, "" for none.
    open_region: String,
    companies_table: bool,
    companies_open: bool,
    movers_open: bool,
    sectors_open: bool,
    options_open: bool,
    // The symbols whose long periods show on a log scale.
    log_of: BTreeSet<String>,
}

pub struct Finance {
    api: Api,
    pub focus: FocusHandle,
    path: PathBuf,
    prefs: Prefs,
    pub view: &'static str,
    // A page behind Overview (`overview::PAGES`) or Portfolio (`portfolio::PAGES`).
    pub page: Option<&'static str>,
    // That page shows all its rows.
    pub all_rows: bool,
    // The open stock or instrument, over the view.
    pub detail: Option<String>,
    pub data: Load<FinanceData>,
    pub market: Load<MarketData>,
    pub world: Load<WorldView>,
    pub personal: Load<PersonalPage>,
    pub stock: Load<StockPage>,
    pub instrument: Load<InstrumentPage>,
    pub holding_sort: Sort,
    // The account whose holdings show, empty for all.
    pub account: String,
    pub all_holdings: bool,
    // What Allocation is split by.
    pub split: &'static str,
    // The index beside the portfolio's line, the one beside a stock's, and whether the menu to choose one is open.
    pub compare: Option<&'static str>,
    pub stock_compare: Option<&'static str>,
    pub comparing: bool,
    // Every close of the indexes, which the market data has for 3 months only.
    indexes: HashMap<&'static str, Vec<Bar>>,
    pub watch_sort: Sort,
    // The Watchlist shows only what is held.
    pub held_only: bool,
    find: find::Find,
    // The stocks whose options are being read from IB.
    reading: Vec<String>,
    pub range: &'static str,
    // Portfolio's own period and the one it got from Overview, until a tab is opened.
    lent: Option<(&'static str, &'static str)>,
    // Overview's period, which offers fewer than the portfolio's.
    pub worth_range: &'static str,
    what_if: home_loan::WhatIf,
    pub extra_text: Entity<InputState>,
    // The open forms, at most one for each page behind Overview.
    forms: Vec<edit::Form>,
    pub stock_range: &'static str,
    pub sector_sort: Sort,
    pub company_sort: Sort,
    pub all_companies: bool,
    pub txn: TxnFilter,
    pub txn_text: Entity<InputState>,
    pub note: Option<String>,
    pub menu: bool,
    // The day the shown chart points at; one page shows one chart.
    pub chart: Entity<chart::Cursor>,
    pub heat_w: std::rc::Rc<std::cell::Cell<f32>>,
    // The list keeps its place while a stock or instrument is open over it.
    pub scroll: ScrollHandle,
    // Where the view stood when the page behind it was opened.
    view_top: Top,
    pub detail_scroll: PageScroll,
    _subs: Vec<Subscription>,
}

impl EventEmitter<AskChat> for Finance {}

impl Finance {
    pub fn new(api: Api, dir: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let path = dir.join(FILE);
        let prefs: Prefs = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        let view = rules::VIEWS.iter().map(|v| v.0).find(|v| *v == prefs.view);
        let txn_text = cx.new(|cx| InputState::new(window, cx).placeholder("Name or symbol"));
        let extra_text = cx.new(|cx| InputState::new(window, cx).placeholder("NOK a month"));
        let subs = vec![
            cx.subscribe(&txn_text, |f, i, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    f.txn.text = i.read(cx).value().to_string();
                    cx.notify();
                }
            }),
            cx.subscribe(&extra_text, |_, _, ev: &InputEvent, cx| {
                if matches!(ev, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        Self {
            api,
            focus: cx.focus_handle(),
            path,
            prefs,
            // Markets hides nothing on a device that starts hidden.
            view: view.unwrap_or("markets"),
            page: None,
            all_rows: false,
            detail: None,
            data: Load::default(),
            market: Load::default(),
            world: Load::default(),
            personal: Load::default(),
            stock: Load::default(),
            instrument: Load::default(),
            holding_sort: Sort::down("value"),
            account: String::new(),
            all_holdings: false,
            split: "holdings",
            compare: None,
            stock_compare: None,
            comparing: false,
            indexes: HashMap::new(),
            watch_sort: Sort::up("name"),
            held_only: false,
            find: find::Find::new(window, cx),
            reading: vec![],
            range: "1Y",
            lent: None,
            worth_range: "1Y",
            what_if: Default::default(),
            extra_text,
            forms: vec![],
            stock_range: "1Y",
            sector_sort: Sort::down("day"),
            company_sort: Sort::down("cap"),
            all_companies: false,
            txn: TxnFilter::default(),
            txn_text,
            note: None,
            menu: false,
            chart: chart::cursor(cx),
            heat_w: Default::default(),
            scroll: ScrollHandle::new(),
            view_top: Top::default(),
            detail_scroll: PageScroll::default(),
            _subs: subs,
        }
    }

    pub fn mine(&self) -> bool {
        self.prefs.shown
    }

    fn save_prefs(&self) {
        if let Ok(t) = serde_json::to_string(&self.prefs) {
            let _ = std::fs::write(&self.path, t);
        }
    }

    pub fn set_mine(&mut self, on: bool, cx: &mut Context<Self>) {
        self.prefs.shown = on;
        self.save_prefs();
        if on && self.view == "overview" {
            self.load_personal(cx);
        }
        cx.notify();
    }

    // What ⌘F goes to where it shows: the Watchlist's field, or that of the transactions.
    pub fn search_field(&self) -> Entity<InputState> {
        let watchlist = self.view == "watchlist" && self.detail.is_none();
        let field = if watchlist { &self.find.text } else { &self.txn_text };
        field.clone()
    }

    pub fn region(&self) -> &str {
        &self.prefs.open_region
    }

    // Shows the indexes of a region, or hides them when they show.
    pub fn toggle_region(&mut self, name: String, cx: &mut Context<Self>) {
        let open = &mut self.prefs.open_region;
        *open = if *open == name { String::new() } else { name };
        self.save_prefs();
        cx.notify();
    }

    pub fn fold(&self, which: &str) -> bool {
        match which {
            "companies" => self.prefs.companies_open,
            "movers" => self.prefs.movers_open,
            "sectors" => self.prefs.sectors_open,
            "options" => self.prefs.options_open,
            _ => self.prefs.companies_table,
        }
    }

    pub fn toggle(&mut self, which: &str, cx: &mut Context<Self>) {
        let p = &mut self.prefs;
        let f = match which {
            "companies" => &mut p.companies_open,
            "movers" => &mut p.movers_open,
            "sectors" => &mut p.sectors_open,
            "options" => &mut p.options_open,
            _ => &mut p.companies_table,
        };
        *f = !*f;
        self.save_prefs();
        cx.notify();
    }

    pub fn on_log(&self, symbol: &str) -> bool {
        self.prefs.log_of.contains(symbol)
    }

    pub fn toggle_log(&mut self, symbol: &str, cx: &mut Context<Self>) {
        if !self.prefs.log_of.remove(symbol) {
            self.prefs.log_of.insert(symbol.into());
        }
        self.save_prefs();
        cx.notify();
    }

    // Fetches a route in the background and hands the result to `set`; a reply still syncing fetches again in 5 s.
    fn fetch<T: DeserializeOwned + Send + 'static>(
        &mut self,
        path: &'static str,
        query: Vec<(&'static str, String)>,
        slot: fn(&mut Self) -> &mut Load<T>,
        again: fn(&T) -> bool,
        cx: &mut Context<Self>,
    ) {
        self.fetch_try(path, query, slot, again, 0, cx);
    }

    fn fetch_try<T: DeserializeOwned + Send + 'static>(
        &mut self,
        path: &'static str,
        query: Vec<(&'static str, String)>,
        slot: fn(&mut Self) -> &mut Load<T>,
        again: fn(&T) -> bool,
        tries: u32,
        cx: &mut Context<Self>,
    ) {
        if slot(self).busy {
            return;
        }
        slot(self).busy = true;
        let api = self.api.clone();
        let again_query = query.clone();
        cx.spawn(async move |this, cx| {
            let got = cx
                .background_spawn(async move {
                    let q: Vec<(&str, &str)> = query.iter().map(|(k, v)| (*k, v.as_str())).collect();
                    api.finance_get::<T>(path, &q)
                })
                .await;
            let retry = got.as_ref().is_ok_and(again) && rules::ask_again(path, tries);
            let shown = this.update(cx, |f, cx| {
                if !rules::still_shown(path, &again_query, f.detail.as_deref()) {
                    return false;
                }
                let l = slot(f);
                l.busy = false;
                match got {
                    Ok(d) => {
                        l.data = Some(d);
                        l.error = None;
                    }
                    Err(e) => l.error = Some(e),
                }
                cx.notify();
                true
            });
            if retry && shown.unwrap_or(false) {
                wake::wait(Duration::from_secs(5), Scope::Page(Page::Finance), cx).await;
                let _ = this.update(cx, |f, cx| {
                    if rules::still_shown(path, &again_query, f.detail.as_deref()) {
                        f.fetch_try(path, again_query, slot, again, tries + 1, cx);
                    }
                });
            }
        })
        .detach();
    }

    // Loads what the page shows: the portfolio, the market data and the shown view's extra.
    pub fn load(&mut self, cx: &mut Context<Self>) {
        self.fetch("/api/finance", vec![], |f| &mut f.data, |d: &FinanceData| d.syncing, cx);
        self.load_market(cx);
        self.fetch(
            "/api/finance/world",
            vec![],
            |f| &mut f.world,
            |d: &WorldView| d.syncing,
            cx,
        );
        if self.view == "overview" && self.mine() {
            self.load_personal(cx);
        }
        if self.detail.is_some() {
            self.load_detail(cx);
        }
        self.load_indexes(cx);
    }

    // The closes of the indexes that show: the compared ones, or both on Returns. Without an answer the 3 months stay.
    fn load_indexes(&mut self, cx: &mut Context<Self>) {
        let returns = self.page == Some("returns");
        for symbol in market::INDEX_SYMBOLS {
            if !returns && ![self.compare, self.stock_compare].contains(&Some(symbol)) {
                continue;
            }
            let api = self.api.clone();
            cx.spawn(async move |this, cx| {
                let got = cx
                    .background_spawn(async move {
                        api.finance_get::<StockPage>("/api/finance/stock", &[("symbol", symbol)])
                    })
                    .await;
                let Some(page) = got.ok().filter(|p| !p.bars.is_empty()) else {
                    return;
                };
                let _ = this.update(cx, |f, cx| {
                    f.indexes.insert(symbol, page.bars);
                    cx.notify();
                });
            })
            .detach();
        }
    }

    pub fn closes(&self, symbol: &str) -> &[Bar] {
        let recent = || self.market.data.as_ref()?.closes.get(symbol);
        self.indexes.get(symbol).or_else(recent).map_or(&[][..], Vec::as_slice)
    }

    // The index chosen on the page that shows.
    pub fn compared(&self) -> Option<&'static str> {
        if self.detail.is_some() {
            self.stock_compare
        } else {
            self.compare
        }
    }

    pub fn set_compare(&mut self, symbol: Option<&'static str>, cx: &mut Context<Self>) {
        if self.detail.is_some() {
            self.stock_compare = symbol;
        } else {
            self.compare = symbol;
        }
        self.load_indexes(cx);
        cx.notify();
    }

    fn load_market(&mut self, cx: &mut Context<Self>) {
        self.fetch(
            "/api/finance/market",
            vec![],
            |f| &mut f.market,
            |d: &MarketData| d.syncing,
            cx,
        );
    }

    fn load_personal(&mut self, cx: &mut Context<Self>) {
        self.fetch("/api/finance/personal", vec![], |f| &mut f.personal, |_| false, cx);
    }

    fn load_detail(&mut self, cx: &mut Context<Self>) {
        let Some(key) = self.detail.clone() else { return };
        if self.is_watched(&key) {
            self.fetch(
                "/api/finance/stock",
                vec![("symbol", key)],
                |f| &mut f.stock,
                |d: &StockPage| d.bars.is_empty(),
                cx,
            );
        } else {
            self.fetch(
                "/api/finance/instrument",
                vec![("key", key)],
                |f| &mut f.instrument,
                |d: &InstrumentPage| d.loading,
                cx,
            );
        }
    }

    pub fn is_watched(&self, key: &str) -> bool {
        let held = self
            .data
            .data
            .as_ref()
            .is_some_and(|d| d.holdings.iter().any(|h| h.symbol == key));
        held || self
            .market
            .data
            .as_ref()
            .is_some_and(|m| m.watchlist.iter().any(|w| w.symbol == key))
    }

    pub fn set_view(&mut self, view: &'static str, cx: &mut Context<Self>) {
        // A period chosen on Portfolio since then is its own.
        if let Some((own, _)) = self.lent.take().filter(|(_, lent)| *lent == self.range) {
            self.range = own;
        }
        self.view = view;
        self.prefs.view = view.into();
        self.save_prefs();
        self.page = None;
        self.leave_forms(cx);
        self.note = None;
        self.scroll.set_offset(Point::default());
        if view == "overview" && self.mine() && self.personal.data.is_none() {
            self.load_personal(cx);
        }
        cx.notify();
    }

    // Opens Portfolio on another page's period.
    pub fn lend_period(&mut self, period: &'static str, cx: &mut Context<Self>) {
        self.set_view("portfolio", cx);
        self.lent = Some((self.range, period));
        self.range = period;
    }

    pub fn open_page(&mut self, page: Option<&'static str>, cx: &mut Context<Self>) {
        let top = match (self.page, page) {
            (Some(_), None) => self.view_top,
            (None, Some(_)) => {
                self.view_top = Top::of(&self.scroll);
                Top::default()
            }
            _ => Top::default(),
        };
        self.page = page;
        self.leave_forms(cx);
        self.all_rows = false;
        self.what_if = Default::default();
        top.put(&self.scroll);
        self.load_indexes(cx);
        cx.notify();
    }

    pub fn open(&mut self, key: String, window: &mut Window, cx: &mut Context<Self>) {
        self.detail_scroll.put(&key, Top::default());
        self.detail = Some(key);
        self.comparing = false;
        self.note = None;
        self.stock = Load::default();
        self.instrument = Load::default();
        self.load_detail(cx);
        self.focus.focus(window, cx);
        cx.notify();
    }

    pub fn back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.detail.take().is_none() && self.page.take().is_some() {
            self.leave_forms(cx);
            self.view_top.put(&self.scroll);
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn back_key(&mut self, _: &Back, window: &mut Window, cx: &mut Context<Self>) {
        if std::mem::take(&mut self.menu) | std::mem::take(&mut self.comparing) {
            cx.notify();
        } else if self.open_form().is_some() {
            self.close_form(window, cx);
        } else if self.search_field() != self.find.text || !self.clear_find(window, cx) {
            self.back(window, cx);
        }
    }

    pub fn say(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.note = Some(text.into());
        cx.notify();
    }

    pub fn sync(&mut self, cx: &mut Context<Self>) {
        let api = self.api.clone();
        let markets = self.view == "markets";
        cx.spawn(async move |this, cx| {
            let got = cx.background_spawn(async move { api.finance_sync(markets) }).await;
            let _ = this.update(cx, |f, cx| match got {
                Ok(text) => {
                    f.say(text, cx);
                    f.load(cx);
                }
                Err(e) => f.say(format!("Sync not started: {e}"), cx),
            });
        })
        .detach();
    }

    // Asks for IB activity statements and adds them one after the other.
    pub fn add_statement(&mut self, cx: &mut Context<Self>) {
        let pick = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Add".into()),
        });
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let Ok(Ok(Some(paths))) = pick.await else { return };
            let _ = this.update(cx, |f, cx| f.say("Adding the statement…", cx));
            let said = cx
                .background_spawn(async move {
                    let said = paths.iter().map(|p| send_statement(&api, p));
                    said.collect::<Vec<_>>().join("\n")
                })
                .await;
            let _ = this.update(cx, |f, cx| {
                f.say(said, cx);
                f.load(cx);
            });
        })
        .detach();
    }

    pub fn unwatch(&mut self, symbol: String, cx: &mut Context<Self>) {
        let api = self.api.clone();
        cx.spawn(async move |this, cx| {
            let s = symbol.clone();
            let got = cx.background_spawn(async move { api.finance_unwatch(&s) }).await;
            let _ = this.update(cx, |f, cx| {
                if let Err(e) = got {
                    return f.say(format!("Not removed: {e}"), cx);
                }
                f.say(format!("Removed {symbol}"), cx);
                if let Some(m) = &mut f.market.data {
                    m.watchlist.retain(|w| w.symbol != symbol);
                }
                f.load_market(cx);
            });
        })
        .detach();
    }

    // Ask Claude: the portfolio prompt, or the markets prompt while the portfolio is hidden.
    pub fn ask(&mut self, cx: &mut Context<Self>) {
        let text = match (self.mine(), &self.data.data) {
            (true, Some(d)) => rules::finance_ask(&self.named(d), now_ms(), false),
            _ => world::markets_ask(self.world.data.as_ref()),
        };
        cx.emit(AskChat {
            text,
            profile: "personal".into(),
            id: None,
        });
    }

    pub fn asked(&mut self, sent: Result<(), String>, _: &mut Window, cx: &mut Context<Self>) {
        if let Err(e) = sent {
            self.say(e, cx);
        }
    }

    // The portfolio with holdings named by their watchlist entries.
    pub fn named(&self, d: &FinanceData) -> FinanceData {
        match &self.market.data {
            Some(m) => market::named_holdings(d, &m.watchlist),
            None => d.clone(),
        }
    }

    pub fn set_txn(&mut self, f: impl FnOnce(&mut TxnFilter), cx: &mut Context<Self>) {
        f(&mut self.txn);
        cx.notify();
    }

    // What failed to load again while the page still shows the older data.
    fn stale(&self) -> Option<String> {
        fn of<T>(what: &str, l: &Load<T>) -> Option<String> {
            let e = l.error.as_ref().filter(|_| l.data.is_some())?;
            Some(format!("Could not refresh {what}: {e}"))
        }
        if let Some(key) = &self.detail {
            return if self.is_watched(key) {
                of(key, &self.stock)
            } else {
                of(key, &self.instrument)
            };
        }
        match self.view {
            "overview" | "portfolio" if !self.mine() => None,
            "overview" => of("my finances", &self.personal),
            "portfolio" => of("the portfolio", &self.data),
            "watchlist" => of("the watchlist", &self.market),
            _ => of("markets", &self.world).or_else(|| of("the watchlist", &self.market)),
        }
    }

    // What shows, for Back and Forward: the view, the page behind it and the open stock, "" for none.
    pub fn place(&self) -> Spot {
        let detail = self.detail.as_deref().unwrap_or_default();
        let top = if detail.is_empty() {
            Top::of(&self.scroll)
        } else {
            self.detail_scroll.at(detail)
        };
        Spot::new(&[self.view, self.page.unwrap_or_default(), detail], top)
    }

    pub fn go_to(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let parts = spot.parts();
        let [view, page, detail] = parts.as_slice() else {
            return false;
        };
        let Some(view) = rules::VIEWS.iter().map(|v| v.0).find(|v| v == view) else {
            return false;
        };
        let pages = overview::PAGES.iter().chain(&portfolio::PAGES);
        let page = pages.map(|p| p.0).find(|p| p == page);
        if self.view != view {
            self.set_view(view, cx);
        }
        if self.page != page {
            self.open_page(page, cx);
        }
        if detail.is_empty() {
            self.detail = None;
            self.comparing = false;
            spot.top.put(&self.scroll);
        } else {
            if self.detail.as_deref() != Some(*detail) {
                self.open((*detail).to_owned(), window, cx);
            }
            self.detail_scroll.put(detail, spot.top);
        }
        cx.notify();
        true
    }

    pub fn bridge_state(&self) -> Value {
        let err = |e: &Option<String>| e.clone();
        json!({
            "view": self.view,
            "page": self.page,
            "detail": self.detail,
            "mine": self.mine(),
            "accounts": self.data.data.as_ref().map(|d| d.accounts.len()),
            "holdings": self.data.data.as_ref().map(|d| rules::holding_rows(d, "value").len()),
            "watchlist": self.market.data.as_ref().map(|m| m.watchlist.len()),
            "regions": self.world.data.as_ref().map(|w| w.regions.iter().map(|r| r.name.clone()).collect::<Vec<_>>()),
            "stock": self.stock.data.as_ref().map(|s| s.entry.symbol.clone()),
            "instrument": self.instrument.data.as_ref().map(|i| i.key.clone()),
            "errors": [err(&self.data.error), err(&self.market.error), err(&self.world.error), err(&self.personal.error)],
            "stale": self.stale(),
            "note": self.note,
            "found": self.find.hits(),
            "form": self.open_form().map(edit::Form::title),
        })
    }
}
