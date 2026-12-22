// Dividends and fees, behind Portfolio: per year and per holding.
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::Finance;
use super::data::FinanceData;
use super::rules::dividends_and_fees;
use super::view::{Row, card_group, nok, note, section, value_row};
use crate::hub::now_ms;
use crate::hub::time::day_text;
use crate::theme::Theme;

impl Finance {
    pub(super) fn dividends_el(&self, d: &FinanceData, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        let df = dividends_and_fees(d);
        let years = df.years.iter().map(|y| {
            value_row(
                SharedString::from(format!("fn-year-{}", y.year)),
                Row {
                    label: y.year.clone(),
                    meta: format!(
                        "Tax {} · Fees {} · Interest {}",
                        nok(Some(y.tax_nok)),
                        nok(Some(y.fees_nok)),
                        nok(Some(y.interest_nok))
                    ),
                    value: nok(Some(y.dividends_nok)),
                    change: None,
                    tone: None,
                },
                None,
                &c,
            )
        });
        let inst = df.by_instrument.iter().map(|i| {
            value_row(
                SharedString::from(format!("fn-div-{}{}", i.symbol, i.name)),
                Row {
                    label: if i.name.is_empty() {
                        i.symbol.clone()
                    } else {
                        i.name.clone()
                    },
                    meta: format!(
                        "{} {} · last {}",
                        i.count,
                        if i.count == 1 { "payment" } else { "payments" },
                        day_text(&i.last_date, now_ms())
                    ),
                    value: nok(Some(i.dividends_nok)),
                    change: None,
                    tone: None,
                },
                None,
                &c,
            )
        });
        let years: Vec<Stateful<Div>> = years.collect();
        let inst: Vec<Stateful<Div>> = inst.collect();
        card_group([section("Dividends and fees", None, &c)])
            .when(!df.note.is_empty(), |el| el.child(note(df.note.clone(), &c)))
            .when(df.years.is_empty(), |el| el.child(note("No dividends or fees", &c)))
            .children(years)
            .when(!inst.is_empty(), |el| {
                el.section(section("Dividends per holding", None, &c))
            })
            .children(inst)
            .into_any_element()
    }
}
