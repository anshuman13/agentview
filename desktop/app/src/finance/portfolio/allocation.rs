// How the portfolio is spread: one stacked bar with its legend, by holding, sector, currency or account. With few
// holdings the table says it, and a line under it names the currencies and sectors.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::holdings::title;
use crate::finance::Finance;
use crate::finance::data::FinanceData;
use crate::finance::market::sector_shares;
use crate::finance::rules::{Share, holding_rows, summary};
use crate::finance::view::{section, share};
use crate::theme::{Theme, kit, tokens};

// As many parts as there are chart colours; the rest is one more, Other.
const PARTS: usize = 6;
// With this many holdings or fewer the table is enough.
const FEW: usize = 3;

pub(crate) fn by_holding(d: &FinanceData) -> Vec<Share> {
    let mut out: Vec<Share> = vec![];
    for r in holding_rows(d, "value") {
        let (Some(value_nok), Some(weight)) = (r.value_nok, r.weight) else {
            continue;
        };
        let key = if r.symbol.is_empty() { &r.name } else { &r.symbol };
        // The same stock in two accounts.
        if let Some(s) = out.iter_mut().find(|s| s.key == *key) {
            s.value_nok += value_nok;
            s.share += weight;
        } else {
            out.push(Share {
                key: key.clone(),
                label: title(&r).to_string(),
                value_nok,
                share: weight,
            });
        }
    }
    out.sort_by(|a, b| b.value_nok.total_cmp(&a.value_nok));
    out
}

// The largest parts with their share, and what is left as Other.
fn parts(shares: &[Share]) -> Vec<(String, f64)> {
    let shares: Vec<&Share> = shares.iter().filter(|s| s.share > 0.0).collect();
    let rest: f64 = shares.iter().skip(PARTS).map(|s| s.share).sum();
    let named = shares.iter().take(PARTS).map(|s| (s.label.clone(), s.share));
    named.chain((rest > 0.0).then(|| ("Other".into(), rest))).collect()
}

fn percent(n: f64) -> String {
    if n < 0.005 { "<1%".into() } else { share(Some(n)) }
}

fn line(shares: &[Share]) -> String {
    let words = |(label, n): (String, f64)| format!("{label} {}", percent(n));
    parts(shares).into_iter().map(words).collect::<Vec<_>>().join(", ")
}

impl Finance {
    pub(super) fn allocation_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        let s = summary(d);
        let holdings = by_holding(d);
        if holdings.is_empty() {
            return None;
        }
        // Only when at least half of the value has a sector.
        let sectors = self
            .market
            .data
            .as_ref()
            .map(|m| sector_shares(d, m))
            .filter(|all| all.iter().filter(|s| s.key != "Unknown").map(|s| s.share).sum::<f64>() >= 0.5);
        if holdings.len() <= FEW {
            let lines = [Some(line(&s.by_currency)), sectors.as_deref().map(line)];
            let text = lines.into_iter().flatten().collect::<Vec<_>>().join(" · ");
            // Close under the table it belongs to.
            return Some(kit::note_line(text, &c).py_0().mt(px(-16.)));
        }
        let mut splits = vec![("holdings", "Holdings", holdings)];
        splits.extend(sectors.map(|s| ("sectors", "Sectors", s)));
        splits.push(("currencies", "Currencies", s.by_currency));
        if s.by_account.len() > 1 {
            splits.push(("accounts", "Accounts", s.by_account));
        }
        let options: Vec<(&'static str, &'static str)> = splits.iter().map(|s| (s.0, s.1)).collect();
        let at = splits.iter().position(|s| s.0 == self.split).unwrap_or(0);
        let picker = self.seg(
            "fn-split",
            &options,
            options[at].0,
            |f, v, cx| {
                f.split = v;
                cx.notify();
            },
            cx,
        );
        let colors = [c.chart1, c.chart2, c.chart3, c.chart4, c.chart5, c.chart6];
        let color = |i: usize| colors.get(i).copied().unwrap_or(c.fg_muted);
        let parts = parts(&splits[at].2);
        let last = parts.len().saturating_sub(1);
        let bar = parts.iter().enumerate().map(|(i, (_, n))| {
            div()
                .h_full()
                .w(relative(*n as f32))
                .min_w(px(2.))
                .bg(color(i))
                .when(i == 0, |d| d.rounded_l(px(4.)))
                .when(i == last, |d| d.rounded_r(px(4.)))
        });
        let legend = parts.iter().enumerate().map(|(i, (label, n))| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_6)
                .child(div().flex_none().size(px(8.)).rounded_full().bg(color(i)))
                .child(kit::cut(label.clone()).max_w(px(200.)))
                .child(div().text_color(c.fg_strong).child(percent(*n)))
        });
        let body = div()
            .id("fn-allocation")
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(div().flex().w_full().h(px(12.)).gap(px(2.)).children(bar))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap_x(tokens::SPACE_16)
                    .gap_y(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .children(legend),
            );
        Some(kit::group(
            section("Allocation", Some(picker.into_any_element()), &c),
            body,
        ))
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;

    #[test]
    fn what_has_no_colour_of_its_own_is_other() {
        let shares = |n: usize| -> Vec<Share> {
            let one = |i: usize| Share {
                key: i.to_string(),
                label: format!("Part {i}"),
                value_nok: 1.0,
                share: 0.125,
            };
            (0..n).map(one).collect()
        };
        assert_eq!(parts(&shares(6)).len(), 6);
        let eight = parts(&shares(8));
        assert_eq!(eight.len(), 7);
        assert_eq!(eight[6], ("Other".to_string(), 0.25));
        assert_eq!(line(&shares(2)), "Part 0 13%, Part 1 13%");
    }
}
