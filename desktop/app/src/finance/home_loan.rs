// Home, behind Overview: what of it is yours, the monthly payment, and the loan down to 0.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::{Mortgage, PersonalData};
use super::overview::{legend, split_bar};
use super::personal_rules::{Loan, loan, loan_days, months_on, mortgage_split};
use super::portfolio::today;
use super::view::{nb, nok, note, section, stat, stats};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::theme::chart::{self, Series};
use crate::theme::{Theme, kit, tokens};

fn paid_off(l: &Loan, today: &str) -> String {
    months_on(today, l.months()).map_or("-".into(), |d| d.strftime("%b %Y").to_string())
}

fn as_of(day: Option<&String>) -> Option<String> {
    let day = day.filter(|d| !d.is_empty())?;
    Some(format!("as of {}", day_text(day, now_ms())))
}

impl Finance {
    pub(super) fn home_el(&self, d: &PersonalData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let m = &d.mortgage;
        if m.balance.is_none() && m.property_value.is_none() {
            return kit::empty("No home yet. Add its value and the loan in the phone app", &c).into_any_element();
        }
        let split = mortgage_split(m);
        let owned = split.equity.zip(m.balance).map(|(equity, balance)| {
            let share = split.ltv_pct.map(|n| format!("Loan to value {}%", nb(n, 0, 1)));
            div()
                .flex()
                .flex_col()
                .gap(tokens::SPACE_8)
                .px(tokens::SPACE_16)
                .pb(tokens::SPACE_16)
                .child(split_bar([(equity, c.chart1), (balance, c.chart2)]))
                .children(share.map(|s| div().text_color(c.fg_muted).child(s)))
        });
        let worth = kit::card(&c)
            .child(stats([
                stat("Equity", nok(split.equity), None, None, &c),
                stat("Loan", nok(m.balance), None, as_of(m.as_of.as_ref()), &c),
                stat("Value", nok(m.property_value), None, as_of(m.value_as_of.as_ref()), &c),
            ]))
            .children(owned);
        let payment = split.payment.zip(split.interest).zip(split.principal);
        let payment = payment.map(|((payment, interest), principal)| {
            let parts = [("Interest", interest, c.chart3), ("Principal", principal, c.chart4)];
            let body = kit::card(&c)
                .child(stats([stat("Payment", nok(Some(payment)), None, None, &c)]).pb_0())
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(tokens::SPACE_8)
                        .p(tokens::SPACE_16)
                        .child(split_bar(parts.map(|(_, n, color)| (n, color))))
                        .child(legend(parts, &c)),
                );
            kit::group(section("Monthly payment", None, &c), body)
        });
        div()
            .flex()
            .flex_col()
            .gap(px(28.))
            .child(worth)
            .children(payment)
            .children(self.loan_el(m, cx))
            .into_any_element()
    }

    fn loan_el(&self, m: &Mortgage, cx: &mut Context<Self>) -> Option<Div> {
        let c = Theme::of(cx).c;
        m.balance.filter(|b| *b > 0.0)?;
        let Some(now) = loan(m, 0.0, 0.0) else {
            let text = "Add the rate and the years left in the phone app to see the loan run down";
            return Some(kit::group(section("Loan", None, &c), note(text, &c)));
        };
        let today = today();
        let line = Series::new("", c.chart2, loan_days(&now, &today));
        let pointed = self.chart.read(cx).day().and_then(|day| line.read(Some(day)));
        let (left, words) = match pointed.and_then(|r| Some((r.value, r.day?))) {
            Some((value, day)) => (value, chart::day_text(day)),
            None => {
                let interest = nok(Some(now.interest));
                let words = format!("paid off {}, {interest} interest still to pay", paid_off(&now, &today));
                (now.left[0], words)
            }
        };
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .child(chart::head(nok(Some(left)), None, words, &c))
            .child(chart::chart("fn-loan", &self.chart, vec![line], |n| nb(n, 0, 0)).within(0.0, now.left[0] * 1.04))
            .child(note("Annuity loan, fixed rate, before tax relief", &c).p_0());
        Some(kit::group(section("Loan", None, &c), body))
    }
}
