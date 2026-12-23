// Overview, the first tab: net worth with its line, the four parts it is made of, what is worth a look, where a month's
// income goes, and this year's net. Every row opens its page. Hidden, only a Show row is left.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{Bar, PersonalData, PersonalPage, WorthDay};
use super::edit::{Edit, Form};
use super::holdings::{signed, whole};
use super::market::{cut, period_from};
use super::personal_rules::{
    BudgetSummary, Known, Look, To, Worth, budget_summary, income_totals, month_parts, net_change, paid_in, paid_text,
    start_day, worth_a_look, worth_days,
};
use super::portfolio::today;
use super::view::{link, list_row, nb, nok, pct1, period_words, section, share, signed_nok, tone, trail};
use crate::format::jround;
use crate::theme::chart::{self, Series};
use crate::theme::tokens::Colors;
use crate::theme::{Theme, kit, tokens};
use crate::time::now_ms;

pub(super) const PAGES: [(&str, &str); 5] = [
    ("home", "Home"),
    ("cash", "Cash"),
    ("income", "Income"),
    ("budget", "Budget"),
    ("pension", "Pension"),
];
const PERIODS: [(&str, &str); 4] = [("1M", "1M"), ("3M", "3M"), ("1Y", "1Y"), ("All", "All")];

struct Part {
    name: &'static str,
    // Its page, or Portfolio.
    to: To,
    now: fn(&Worth) -> Option<f64>,
    of: fn(&WorthDay) -> f64,
}

const PARTS: [Part; 4] = [
    Part {
        name: "Home",
        to: To::Page("overview", "home"),
        now: |w| w.home,
        of: |d| d.equity,
    },
    Part {
        name: "Cash",
        to: To::Page("overview", "cash"),
        now: |w| w.cash,
        of: |d| d.cash,
    },
    Part {
        name: "Investments",
        to: To::Portfolio,
        now: |w| w.investments,
        of: |d| d.investments,
    },
    Part {
        name: "Pension",
        to: To::Page("overview", "pension"),
        now: |w| w.pension,
        of: |d| d.pension,
    },
];

// One bar of the parts above 0, each as wide as its share of them.
pub(super) fn split_bar(parts: impl IntoIterator<Item = (f64, Hsla)>) -> Div {
    let parts: Vec<(f64, Hsla)> = parts.into_iter().filter(|(n, _)| *n > 0.0).collect();
    let sum: f64 = parts.iter().map(|(n, _)| n).sum();
    let last = parts.len().saturating_sub(1);
    let pieces = parts.into_iter().enumerate().map(|(i, (n, color))| {
        div()
            .h_full()
            .w(relative((n / sum) as f32))
            .min_w(px(2.))
            .bg(color)
            .when(i == 0, |d| d.rounded_l(px(4.)))
            .when(i == last, |d| d.rounded_r(px(4.)))
    });
    div().flex().w_full().h(px(12.)).gap(px(2.)).children(pieces)
}

fn mark(color: Hsla) -> Div {
    div().flex_none().size(px(8.)).rounded_full().bg(color)
}

// What a bar's pieces are, with their amounts; one of 0 is left out, as the bar does.
pub(super) fn legend(parts: impl IntoIterator<Item = (&'static str, f64, Hsla)>, c: &Colors) -> Div {
    let items = parts.into_iter().filter(|p| p.1 > 0.0).map(|(label, n, color)| {
        div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_6)
            .child(mark(color))
            .child(label)
            .child(div().text_color(c.fg_strong).child(whole(n)))
    });
    div()
        .flex()
        .flex_wrap()
        .gap_x(tokens::SPACE_16)
        .gap_y(tokens::SPACE_4)
        .text_size(tokens::TEXT_SMALL)
        .text_color(c.fg_muted)
        .children(items)
}

// Income, outgoings and what is left, over the bar of where the income goes.
pub(super) fn month_el(d: &PersonalData, b: &BudgetSummary, c: &Colors) -> Div {
    // Without a line or a loan nobody knows what goes out, so nothing is said to be left either.
    let spent = !b.lines.is_empty();
    let left = b.surplus.filter(|_| spent);
    let short = left.filter(|s| *s < 0.0);
    let saved = b.savings_rate_pct.filter(|_| spent && short.is_none());
    let items = [
        ("Income", b.income.map(whole), c.fg_strong),
        ("Out", spent.then(|| whole(b.outgoings)), c.fg_strong),
        (
            "Left",
            left.map(whole),
            if short.is_some() { c.loss } else { c.fg_strong },
        ),
        ("Saved", saved.map(|n| format!("{}%", nb(n, 0, 1))), c.fg_strong),
    ];
    let numbers = items.into_iter().filter_map(|(label, text, color)| {
        let number = div().text_color(color).font_weight(FontWeight::MEDIUM).child(text?);
        let label = div().text_color(c.fg_muted).child(label);
        Some(
            div()
                .flex()
                .gap(tokens::SPACE_6)
                .whitespace_nowrap()
                .child(label)
                .child(number),
        )
    });
    let m = month_parts(d, b);
    let parts = [
        ("Interest", m.interest, c.chart3),
        ("Principal", m.principal, c.chart4),
        ("Other outgoings", m.other, c.chart5),
        ("Left over", m.left, c.chart6),
    ];
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_8)
        .child(div().flex().flex_wrap().gap_x(tokens::SPACE_24).children(numbers))
        .when(spent, |d| {
            d.child(split_bar(parts.map(|(_, n, color)| (n, color))))
                .child(legend(parts, c))
        })
}

fn chevron(c: &Colors) -> Svg {
    kit::icon("chevron-right", px(14.), c.fg_muted)
}

// A row's end where there is no data yet: a click opens its page with the form.
fn add(c: &Colors) -> Div {
    div().text_color(c.fg_muted).child("Add")
}

// A number at the right of a column of its own.
fn column(width: Pixels, text: String, color: Hsla) -> Div {
    div()
        .flex_none()
        .w(width)
        .text_right()
        .whitespace_nowrap()
        .text_color(color)
        .child(text)
}

impl Finance {
    pub(super) fn mine_el(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        if !self.mine() {
            let hidden = self.hidden_row("fn-hidden-overview", "Overview hidden", cx);
            return kit::list(vec![hidden.into_any_element()], kit::ROW_PAD, &c);
        }
        let Some(page) = &self.personal.data else {
            return match &self.personal.error {
                Some(e) => self.failed(format!("Could not load my finances: {e}"), cx),
                None => kit::loading("fn-overview-loading", 6),
            };
        };
        let d = &page.data;
        let form = self.open_form();
        let edit = self.page.and_then(Edit::of);
        let missing = edit.clone().filter(|e| !e.known(d));
        let body = match (form, missing, self.page) {
            (Some(form), _, _) => self.form_el(form, cx).into_any_element(),
            (None, Some(edit), _) => self.nothing_el(edit, cx).into_any_element(),
            (_, _, Some("home")) => self.home_el(d, cx),
            (_, _, Some("cash")) => self.cash_el(d, cx),
            (_, _, Some("income")) => self.income_el(d, cx),
            (_, _, Some("budget")) => self.budget_el(d, cx),
            (_, _, Some("pension")) => self.pension_el(d, cx),
            _ => return self.worth_el(page, cx),
        };
        let title = PAGES.iter().find(|(p, _)| Some(*p) == self.page).map_or("", |p| p.1);
        let title = form.map_or(title, Form::title);
        // An empty page has its button in the middle, and a form its own two.
        let change = edit
            .filter(|e| form.is_none() && e.known(d))
            .map(|e| self.edit_button(e, cx));
        let back = div().flex().child(
            kit::action("fn-page-back", "Overview", "arrow-left", &c)
                .ml(px(-8.))
                .on_click(cx.listener(|f, _, _, cx| f.open_page(None, cx))),
        );
        let head = div()
            .flex()
            .items_center()
            .justify_between()
            .min_h(tokens::H_CONTROL)
            .child(
                div()
                    .text_size(tokens::TEXT_HEADLINE)
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(c.fg_strong)
                    .child(title),
            )
            .children(change);
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(back)
            .child(head)
            .child(body)
    }

    // Opens what a line of Overview is about.
    fn go(&mut self, to: &To, window: &mut Window, cx: &mut Context<Self>) {
        match to {
            To::Page(view, page) => {
                if self.view != *view {
                    self.set_view(view, cx);
                }
                self.open_page((!page.is_empty()).then_some(*page), cx);
            }
            To::Portfolio => self.lend_period(self.worth_range, cx),
            To::Stock(symbol) => self.open(symbol.clone(), window, cx),
        }
    }

    fn to(&self, row: Stateful<Div>, to: To, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        link(row, &c, cx)
            .on_click(cx.listener(move |f, _, window, cx| f.go(&to, window, cx)))
            .into_any_element()
    }

    // A row without data, whose page opens with its form.
    fn to_add(&self, row: Stateful<Div>, to: To, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        link(row, &c, cx)
            .on_click(cx.listener(move |f, _, window, cx| {
                f.go(&to, window, cx);
                if let Some(edit) = f.page.and_then(Edit::of) {
                    f.start_edit(edit, window, cx);
                }
            }))
            .into_any_element()
    }

    fn worth_el(&self, page: &PersonalPage, cx: &mut Context<Self>) -> Div {
        let d = &page.data;
        let now = Worth::of(d, page.investments);
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(self.parts_el(d, now, cx))
            .children(self.looks_el(d, cx))
            .child(self.month_row(d, cx))
            .child(self.income_row(d, cx))
    }

    // The number, its line, the bar and its four rows. All of them follow the day the line is pointed at.
    fn parts_el(&self, d: &PersonalData, now: Worth, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let today = today();
        let days = worth_days(&d.snapshots, now, &today);
        let from = period_from(self.worth_range, &today);
        let bars = |of: fn(&WorthDay) -> f64| -> Vec<Bar> {
            let bar = |d: &WorthDay| Bar {
                day: d.day.clone(),
                close: of(d),
            };
            cut(&days.iter().map(bar).collect::<Vec<_>>(), from.as_deref())
        };
        let line = |bars: &[Bar]| Series::new("", c.chart1, bars.iter().map(|b| (b.day.clone(), b.close)));
        let total = bars(WorthDay::total);
        let values = line(&total);
        let day = self.chart.read(cx).day();
        let reading = values.read(day);
        let first = total.first().map(|b| b.day.as_str());
        let words = match reading.and_then(|r| r.day) {
            Some(day) => chart::day_text(day),
            None if total.len() > 1 => period_words(self.worth_range, first),
            None => String::new(),
        };
        let head = reading.map(|r| {
            let change = (total.len() > 1).then(|| (signed_nok(Some(r.change)), tone(Some(r.change), &c)));
            chart::head(nok(Some(r.value)), change, words.clone(), &c)
        });
        let picker = self.seg(
            "fn-worth-range",
            &PERIODS,
            self.worth_range,
            |f, v, cx| {
                f.worth_range = v;
                cx.notify();
            },
            cx,
        );
        // A part's value and change, None for one without data today.
        let read: Vec<Option<(f64, f64)>> = PARTS
            .iter()
            .map(|p| {
                (p.now)(&now)?;
                line(&bars(p.of)).read(day).map(|r| (r.value, r.change))
            })
            .collect();
        let sum: f64 = read.iter().flatten().map(|(n, _)| n.max(0.0)).sum();
        // A portfolio that did not load again may miss a deposit its value has.
        let portfolio = self.data.data.as_ref().filter(|_| self.data.error.is_none());
        let start = start_day(&days, from.as_deref());
        let paid = portfolio.zip(start).and_then(|(d, start)| paid_in(d, start, &today));
        let colors = [c.chart1, c.chart2, c.chart3, c.chart4];
        let pieces = read.iter().zip(colors).filter_map(|(r, color)| Some(((*r)?.0, color)));
        let bar = split_bar(pieces);
        let rows = PARTS
            .into_iter()
            .zip(read)
            .zip(colors)
            .map(|((part, read), color)| {
                let invested = read.filter(|_| part.to == To::Portfolio);
                let paid_line = invested.and_then(|(_, change)| Some(paid_text(paid?, change)));
                let two = paid_line.is_some();
                // Pointed at, the line keeps its room, so nothing moves.
                let paid_line = paid_line.map(|text| {
                    kit::cut(text)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .when(day.is_some(), |d| d.invisible())
                });
                let name = div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(div().text_color(c.fg_strong).child(part.name))
                    .children(paid_line);
                let row = div()
                    .id(SharedString::from(format!("fn-part-{}", part.name)))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .min_h(tokens::ROW_H)
                    .px(kit::ROW_PAD)
                    .when(two, |d| d.py(tokens::SPACE_6))
                    .child(mark(color))
                    .child(name);
                let row = match read {
                    Some((value, change)) => {
                        let part = (value > 0.0).then(|| share(Some(value / sum)));
                        let color = tone(Some(jround(change)), &c);
                        row.child(column(px(96.), whole(value), c.fg_strong))
                            .child(column(px(48.), part.unwrap_or_default(), c.fg_muted))
                            .child(column(px(88.), signed(change), color))
                    }
                    None => row.child(add(&c)),
                };
                let row = row.child(chevron(&c));
                if read.is_some() {
                    self.to(row, part.to, cx)
                } else {
                    self.to_add(row, part.to, cx)
                }
            })
            .collect();
        // One day is no line yet.
        let line = (total.len() > 1).then(|| {
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_16)
                .child(chart::chart("fn-worth", &self.chart, vec![values], |n| nb(n, 0, 2)))
                .child(picker)
        });
        let bar = head.is_some().then_some(bar);
        // Over the change column, which ends before the chevron. One day has no change to name.
        let heading = (total.len() > 1).then(|| {
            div()
                .flex()
                .justify_end()
                .pr(kit::ROW_PAD + px(14.) + tokens::SPACE_12)
                .whitespace_nowrap()
                .text_size(tokens::TEXT_META)
                .text_color(c.fg_muted)
                .child(words)
        });
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .children(head)
            .children(line)
            .children(bar)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(tokens::SPACE_4)
                    .children(heading)
                    .child(kit::list(rows, kit::ROW_PAD, &c)),
            )
    }

    fn looks_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let portfolio = self.data.data.as_ref().map(|d| self.named(d));
        let known = Known {
            mine: d,
            portfolio: portfolio.as_ref(),
            market: self.market.data.as_ref(),
        };
        let looks = worth_a_look(&known, now_ms());
        let rows: Vec<AnyElement> = looks
            .into_iter()
            .enumerate()
            .map(|(i, Look { text, to })| {
                let row = div()
                    .id(("fn-look", i))
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_12)
                    .h(tokens::ROW_H)
                    .px(kit::ROW_PAD)
                    .child(kit::cut(text).flex_1().min_w_0())
                    .child(chevron(&c));
                self.to(row, to, cx)
            })
            .collect();
        (!rows.is_empty()).then(|| kit::list(rows, kit::ROW_PAD, &c))
    }

    fn month_row(&self, d: &PersonalData, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let b = budget_summary(d);
        let to = To::Page("overview", "budget");
        let row = if Edit::Budget.known(d) {
            let row = div()
                .id("fn-month")
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .px(kit::ROW_PAD)
                .py(tokens::SPACE_12)
                .child(month_el(d, &b, &c).flex_1().min_w_0())
                .child(chevron(&c));
            self.to(row, to, cx)
        } else {
            let end = vec![add(&c).into_any_element(), chevron(&c).into_any_element()];
            self.to_add(list_row("fn-month", None, "Budget", None, end, &c), to, cx)
        };
        kit::group(section("Each month", None, &c), kit::list(vec![row], kit::ROW_PAD, &c))
    }

    // The newest year's net, and how it differs from the year before.
    fn income_row(&self, d: &PersonalData, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let newest = income_totals(d).into_iter().next();
        // A year without its net says nothing here; its page has the gross.
        let net = newest.as_ref().and_then(|y| Some((y.year, y.known_net()?)));
        let meta = net
            .as_ref()
            .map(|y| div().child(format!("net in {}", y.0)).into_any_element());
        let mut end = match net {
            Some((year, net)) => {
                let change = net_change(&d.payslips, year);
                trail(None, Some(nok(Some(net))), change.map(pct1), change, &c)
            }
            None if newest.is_some() => vec![],
            None => vec![add(&c).into_any_element()],
        };
        end.push(chevron(&c).into_any_element());
        let row = list_row("fn-income", None, "Income", meta, end, &c);
        let row = self.to(row, To::Page("overview", "income"), cx);
        kit::list(vec![row], kit::ROW_PAD, &c)
    }
}
