// The forms of My finances: a cash account, the home with its loan, the budget and the pension. A form stands in place of
// its page and sends one change to `/api/finance/personal`. What is typed stays when a save is refused and when the page is
// left; Cancel and Escape give it up. It is never written to this Mac's disk.
use std::collections::HashSet;

use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Map, Value, json};

use super::rules::budget_summary;
use crate::finance::Finance;
use crate::finance::data::{CashAccount, PersonalData};
use crate::finance::view::{empty_with, nb, section, today};
use crate::theme::Colors;
use crate::theme::kit::Tip as _;
use crate::theme::menu::{self, Entry};
use crate::theme::{Theme, dialog, kit, tokens};

const LABEL_W: Pixels = px(140.);
const FIELD_W: Pixels = px(320.);
const AMOUNT_W: Pixels = px(140.);
// Decimals a number keeps on its way through a field.
const PLACES: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Text,
    // An amount, in which a point may separate thousands.
    Kroner,
    Number,
    // From 0 to 100.
    Percent,
    Day,
}

// One field of a form; `key` is its name in the change.
#[derive(Debug, Clone, Copy)]
struct Ask {
    key: &'static str,
    label: &'static str,
    kind: Kind,
    // What stands after the field, and in it while it is empty.
    unit: &'static str,
    hint: &'static str,
    required: bool,
    // The place of the date this amount has.
    dated: Option<usize>,
}

impl Ask {
    const fn new(key: &'static str, label: &'static str, kind: Kind, unit: &'static str) -> Self {
        Self {
            key,
            label,
            kind,
            unit,
            hint: "",
            required: false,
            dated: None,
        }
    }

    const fn day(key: &'static str, label: &'static str) -> Self {
        Self {
            hint: "YYYY-MM-DD",
            ..Self::new(key, label, Kind::Day, "")
        }
    }

    const fn required(mut self) -> Self {
        self.required = true;
        self
    }

    const fn dated(mut self, at: usize) -> Self {
        self.dated = Some(at);
        self
    }
}

const CASH: [Ask; 4] = [
    Ask::new("name", "Name", Kind::Text, "").required(),
    Ask::new("bank", "Bank", Kind::Text, ""),
    Ask::new("balance", "Balance", Kind::Kroner, "NOK").required().dated(3),
    Ask::day("asOf", "As of"),
];
const HOME: [Ask; 6] = [
    Ask::new("propertyValue", "Value", Kind::Kroner, "NOK").dated(1),
    Ask::day("valueAsOf", "Value as of"),
    Ask::new("balance", "Loan", Kind::Kroner, "NOK").dated(3),
    Ask::day("asOf", "Loan as of"),
    Ask::new("ratePct", "Yearly rate", Kind::Percent, "%"),
    Ask::new("termYears", "Years left", Kind::Number, ""),
];
const BUDGET: [Ask; 1] = [Ask {
    hint: "Average of the last payslips",
    ..Ask::new("income", "Monthly income", Kind::Kroner, "NOK")
}];
const PENSION: [Ask; 3] = [
    Ask::new("balance", "Balance", Kind::Kroner, "NOK").dated(1),
    Ask::day("asOf", "As of"),
    Ask::new("ratePct", "Employer pays", Kind::Percent, "%"),
];

// What a form changes.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Edit {
    // The account as it was, None for a new one.
    Cash(Option<CashAccount>),
    Home,
    Budget,
    Pension,
}

impl Edit {
    // What the button of a page behind Overview edits; Income has none.
    pub(super) fn of(page: &str) -> Option<Self> {
        match page {
            "cash" => Some(Self::Cash(None)),
            "home" => Some(Self::Home),
            "budget" => Some(Self::Budget),
            "pension" => Some(Self::Pension),
            _ => None,
        }
    }

    fn page(&self) -> &'static str {
        match self {
            Self::Cash(_) => "cash",
            Self::Home => "home",
            Self::Budget => "budget",
            Self::Pension => "pension",
        }
    }

    fn title(&self) -> &'static str {
        match self {
            Self::Cash(None) => "Add cash account",
            Self::Cash(Some(_)) => "Edit cash account",
            Self::Home => "Home and loan",
            Self::Budget => "Budget",
            Self::Pension => "Pension",
        }
    }

    fn asks(&self) -> &'static [Ask] {
        match self {
            Self::Cash(_) => &CASH,
            Self::Home => &HOME,
            Self::Budget => &BUDGET,
            Self::Pension => &PENSION,
        }
    }

    // Whether its page has anything to show.
    pub(super) fn known(&self, d: &PersonalData) -> bool {
        match self {
            Self::Cash(_) => !d.cash.is_empty(),
            Self::Home => d.mortgage.balance.is_some() || d.mortgage.property_value.is_some(),
            Self::Budget => {
                let b = budget_summary(d);
                b.income.is_some() || !b.lines.is_empty()
            }
            Self::Pension => d.pension.balance.is_some() || d.pension.rate_pct.is_some(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
struct TypedLine {
    id: Option<String>,
    name: String,
    amount: String,
}

// What the fields of a form say, in the order of its asks, and the budget's lines.
#[derive(Debug, Clone, Default, PartialEq)]
struct Typed {
    values: Vec<String>,
    lines: Vec<TypedLine>,
}

fn filled(edit: &Edit, d: &PersonalData) -> Typed {
    let n = |n: Option<f64>| n.map_or_else(String::new, |n| nb(n, 0, PLACES));
    let day = |d: &Option<String>| d.clone().unwrap_or_default();
    let mut lines = vec![];
    let values = match edit {
        Edit::Cash(None) => vec![String::new(); CASH.len()],
        Edit::Cash(Some(a)) => vec![a.name.clone(), a.bank.clone(), n(Some(a.balance)), a.as_of.clone()],
        Edit::Home => {
            let m = &d.mortgage;
            vec![
                n(m.property_value),
                day(&m.value_as_of),
                n(m.balance),
                day(&m.as_of),
                n(m.rate_pct),
                n(m.term_years),
            ]
        }
        Edit::Budget => {
            lines.extend(d.budget.lines.iter().map(|l| TypedLine {
                id: Some(l.id.clone()),
                name: l.name.clone(),
                amount: n(Some(l.amount)),
            }));
            vec![n(d.budget.income)]
        }
        Edit::Pension => vec![n(d.pension.balance), day(&d.pension.as_of), n(d.pension.rate_pct)],
    };
    Typed { values, lines }
}

// A rate, or years: "5,125" and "5.125". None for what is no number.
fn number(text: &str) -> Option<f64> {
    let plain: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let plain = plain.replace(['−', '–'], "-").replacen(',', ".", 1);
    if !plain.chars().all(|c| c.is_ascii_digit() || "+-.eE".contains(c)) {
        return None;
    }
    plain.parse().ok().filter(|n: &f64| n.is_finite())
}

// Kroner, where a point before exactly three digits separates thousands: "2.500", "1.234.567" and "1.234,50", beside
// "2.5" and "1234.50". One that could be either is refused, such as "1234.500", so no amount is saved a thousand times off.
pub(super) fn amount(text: &str) -> Option<f64> {
    let text = text.trim();
    let whole = text.split(',').next().unwrap_or_default();
    let Some((first, after)) = whole.split_once('.') else {
        return number(text);
    };
    if after.contains(char::is_whitespace) {
        return None;
    }
    let threes = after
        .split('.')
        .all(|g| g.len() == 3 && g.bytes().all(|b| b.is_ascii_digit()));
    let first: String = first.chars().filter(char::is_ascii_digit).collect();
    // "0.125" and ".500" have no thousands to separate.
    if !threes || first.trim_start_matches('0').is_empty() {
        return number(text);
    }
    if first.len() > 3 {
        return None;
    }
    number(&text.replace('.', ""))
}

fn is_day(text: &str) -> bool {
    text.parse::<jiff::civil::Date>().is_ok_and(|d| d.to_string() == text)
}

fn read(ask: &Ask, typed: &str) -> Result<Value, String> {
    let (text, label) = (typed.trim(), ask.label);
    if text.is_empty() {
        return if ask.required {
            Err(format!("{label} is needed"))
        } else {
            Ok(Value::Null)
        };
    }
    match ask.kind {
        Kind::Text => Ok(json!(text)),
        Kind::Kroner | Kind::Number => {
            let n = if ask.kind == Kind::Kroner {
                amount(text)
            } else {
                number(text)
            };
            n.map(|n| json!(n)).ok_or_else(|| format!("{label} must be a number"))
        }
        Kind::Percent => match number(text).filter(|n| (0.0..=100.0).contains(n)) {
            Some(n) => Ok(json!(n)),
            None => Err(format!("{label} must be a number from 0 to 100")),
        },
        Kind::Day if is_day(text) => Ok(json!(text)),
        Kind::Day => Err(format!("{label} must be a date, YYYY-MM-DD")),
    }
}

fn read_lines(typed: &[TypedLine]) -> Result<Value, String> {
    let mut out = vec![];
    for l in typed {
        let (name, typed) = (l.name.trim(), l.amount.trim());
        if name.is_empty() && typed.is_empty() {
            continue;
        }
        if name.is_empty() {
            return Err("Every line needs a name".into());
        }
        let amount = amount(typed).ok_or_else(|| format!("{name} needs an amount"))?;
        let mut line = json!({ "name": name, "amount": amount });
        if let Some(id) = &l.id {
            line["id"] = json!(id);
        }
        out.push(line);
    }
    Ok(json!(out))
}

// The one change a form sends, or what is wrong with the first field that cannot be read.
fn change(edit: &Edit, typed: &Typed) -> Result<Value, String> {
    let mut out = Map::new();
    for (ask, text) in edit.asks().iter().zip(&typed.values) {
        out.insert(ask.key.into(), read(ask, text)?);
    }
    let kind = match edit {
        Edit::Cash(account) => {
            if let Some(a) = account {
                out.insert("id".into(), json!(a.id));
            }
            // No bank is an empty one, and without a date the server takes today's.
            if out["bank"].is_null() {
                out.insert("bank".into(), json!(""));
            }
            if out["asOf"].is_null() {
                out.remove("asOf");
            }
            "cash"
        }
        Edit::Home => "mortgage",
        Edit::Budget => {
            out.insert("lines".into(), read_lines(&typed.lines)?);
            "budget"
        }
        Edit::Pension => "pension",
    };
    out.insert("kind".into(), json!(kind));
    Ok(Value::Object(out))
}

// The date beside an amount: today's once the amount is another one, and the first one again when it is typed back. A
// date the user typed stays (`shared/fixtures/amount-day.json`, Android `finance/personal/PersonalForm.kt`).
fn date_for<'a>(shown: &'a str, first: &'a str, changed: bool, chosen: bool, today: &'a str) -> &'a str {
    match (chosen, changed) {
        (true, _) => shown,
        (_, true) => today,
        _ => first,
    }
}

struct Line {
    id: Option<String>,
    name: Entity<InputState>,
    amount: Entity<InputState>,
}

pub(crate) struct Form {
    edit: Edit,
    // In the order of the edit's asks.
    values: Vec<Entity<InputState>>,
    lines: Vec<Line>,
    // What it said when it opened.
    first: Typed,
    // The places of the dates the user typed.
    chosen: HashSet<usize>,
    error: Option<String>,
    saving: bool,
    // Asks before the account is removed.
    removing: bool,
    subs: Vec<Subscription>,
}

impl Form {
    pub(crate) fn title(&self) -> &'static str {
        self.edit.title()
    }

    // Whether its save for `page` is on its way.
    fn waits(&self, page: &str) -> bool {
        self.saving && self.edit.page() == page
    }

    fn typed(&self, cx: &App) -> Typed {
        let text = |i: &Entity<InputState>| i.read(cx).value().to_string();
        let lines = self.lines.iter().map(|l| TypedLine {
            id: l.id.clone(),
            name: text(&l.name),
            amount: text(&l.amount),
        });
        Typed {
            values: self.values.iter().map(text).collect(),
            lines: lines.collect(),
        }
    }
}

// A field of a form: Enter in it saves.
fn input(
    text: &str,
    hint: &'static str,
    window: &mut Window,
    cx: &mut Context<Finance>,
) -> (Entity<InputState>, Subscription) {
    let text = text.to_string();
    let input = cx.new(|cx| {
        let mut input = InputState::new(window, cx).placeholder(hint);
        input.set_value(text, window, cx);
        input
    });
    let sub = cx.subscribe_in(&input, window, |f, input, ev: &InputEvent, window, cx| match ev {
        InputEvent::PressEnter { .. } => f.save_form(window, cx),
        InputEvent::Change => f.date_amount(input, window, cx),
        _ => {}
    });
    (input, sub)
}

// A label that puts the focus in its field, the field, and its unit.
fn field_row(ask: &Ask, input: &Entity<InputState>, c: &Colors) -> Div {
    let to = input.clone();
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .child(
            div()
                .id(ask.key)
                .flex_none()
                .w(LABEL_W)
                .text_color(c.fg_muted)
                .child(ask.label)
                .on_click(move |_, window, cx| to.update(cx, |i, cx| i.focus(window, cx))),
        )
        .child(div().flex_1().min_w_0().max_w(FIELD_W).child(Input::new(input)))
        .children((!ask.unit.is_empty()).then(|| div().flex_none().text_color(c.fg_muted).child(ask.unit)))
}

impl Finance {
    // The form that shows now.
    pub(crate) fn open_form(&self) -> Option<&Form> {
        let shows = self.mine() && self.detail.is_none();
        let page = self.page.filter(|_| shows)?;
        self.forms.iter().find(|f| f.edit.page() == page)
    }

    // The same, to change it.
    fn form(&mut self) -> Option<&mut Form> {
        let page = self.page?;
        self.forms.iter_mut().find(|f| f.edit.page() == page)
    }

    pub(super) fn start_edit(&mut self, edit: Edit, window: &mut Window, cx: &mut Context<Self>) {
        let Some(page) = self.personal.data.as_ref().filter(|_| self.mine()) else {
            return;
        };
        // It was left with something typed in it.
        if self.forms.iter().any(|f| f.edit == edit) {
            return;
        }
        let first = filled(&edit, &page.data);
        let mut subs = vec![];
        let mut field = |text: &str, hint: &'static str, window: &mut Window, cx: &mut Context<Self>| {
            let (input, sub) = input(text, hint, window, cx);
            subs.push(sub);
            input
        };
        let mut values = vec![];
        for (ask, text) in edit.asks().iter().zip(&first.values) {
            values.push(field(text, ask.hint, window, cx));
        }
        let mut lines = vec![];
        for l in &first.lines {
            lines.push(Line {
                id: l.id.clone(),
                name: field(&l.name, "Name", window, cx),
                amount: field(&l.amount, "NOK", window, cx),
            });
        }
        // An account that is there is mostly opened for its balance.
        let at = if matches!(edit, Edit::Cash(Some(_))) { 2 } else { 0 };
        values[at].update(cx, |i, cx| i.focus(window, cx));
        let mut form = Form {
            edit,
            values,
            lines,
            first,
            chosen: HashSet::new(),
            error: None,
            saving: false,
            removing: false,
            subs,
        };
        form.first = form.typed(cx);
        self.forms.retain(|f| f.edit.page() != form.edit.page());
        self.forms.push(form);
        self.note = None;
        self.scroll.set_offset(Point::default());
        cx.notify();
    }

    // The page is left: a form with nothing typed in it goes, another one waits there.
    pub(crate) fn leave_forms(&mut self, cx: &App) {
        self.forms.retain(|f| f.saving || f.typed(cx) != f.first);
    }

    // Drops the form that shows, for Cancel and Escape.
    pub(crate) fn close_form(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let page = self.page;
        self.forms.retain(|f| Some(f.edit.page()) != page);
        // Only when the form had it: a save can end after the user went elsewhere.
        if self.focus.contains_focused(window, cx) {
            self.focus.focus(window, cx);
        }
        self.scroll.set_offset(Point::default());
        cx.notify();
    }

    fn date_amount(&mut self, input: &Entity<InputState>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(form) = self.open_form() else { return };
        let Some(i) = form.values.iter().position(|v| v == input) else {
            return;
        };
        let ask = form.edit.asks()[i];
        if ask.kind == Kind::Day {
            // Only typing gets here: a date set below sends no change.
            if let Some(form) = self.form() {
                form.chosen.insert(i);
            }
            return;
        }
        let Some(at) = ask.dated else { return };
        let (typed, first) = (form.typed(cx).values, &form.first.values);
        let day = date_for(
            &typed[at],
            &first[at],
            typed[i] != first[i],
            form.chosen.contains(&at),
            &today(),
        )
        .to_string();
        if day != typed[at] {
            form.values[at].update(cx, |v, cx| v.set_value(day, window, cx));
        }
    }

    fn add_line(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (name, name_sub) = input("", "Name", window, cx);
        let (amount, amount_sub) = input("", "NOK", window, cx);
        name.update(cx, |i, cx| i.focus(window, cx));
        if let Some(form) = self.form() {
            form.lines.push(Line { id: None, name, amount });
            form.subs.extend([name_sub, amount_sub]);
        }
        cx.notify();
    }

    fn save_form(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(form) = self.form().filter(|f| !f.saving) else {
            return;
        };
        match change(&form.edit, &form.typed(cx)) {
            Ok(change) => self.send_change(change, window, cx),
            Err(e) => {
                form.error = Some(e);
                cx.notify();
            }
        }
    }

    fn remove_account(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(Edit::Cash(Some(a))) = self.open_form().map(|f| &f.edit) else {
            return;
        };
        let change = json!({ "kind": "cash", "id": a.id, "remove": true });
        self.send_change(change, window, cx);
    }

    fn send_change(&mut self, change: Value, window: &mut Window, cx: &mut Context<Self>) {
        let Some(form) = self.form() else { return };
        form.saving = true;
        form.removing = false;
        form.error = None;
        let page = form.edit.page();
        cx.notify();
        let api = self.api.clone();
        cx.spawn_in(window, async move |this, cx| {
            let got = cx
                .background_spawn(async move { api.finance_personal::<PersonalData>(&change) })
                .await;
            let _ = this.update_in(cx, |f, window, cx| f.change_answered(page, got, window, cx));
        })
        .detach();
    }

    // The server took the change and answers with everything as it is now, or refused it and the form stays as it is.
    fn change_answered(
        &mut self,
        page: &'static str,
        got: Result<PersonalData, String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // It may be given up or out of sight by now.
        let shown = self.open_form().is_some_and(|f| f.waits(page));
        match got {
            Ok(data) => {
                if let Some(p) = &mut self.personal.data {
                    p.data = data;
                }
                if shown {
                    self.close_form(window, cx);
                }
                self.forms.retain(|f| !f.waits(page));
            }
            Err(e) => {
                let text = format!("Not saved: {e}");
                if !shown {
                    self.note = Some(text.clone());
                }
                if let Some(form) = self.forms.iter_mut().find(|f| f.waits(page)) {
                    form.saving = false;
                    form.error = Some(text);
                }
            }
        }
        cx.notify();
    }

    // The quiet button at the title of a page behind Overview.
    pub(super) fn edit_button(&self, edit: Edit, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let (label, icon) = match edit {
            Edit::Cash(_) => ("Add account", "add"),
            _ => ("Edit", "edit"),
        };
        kit::action("fn-edit", label, icon, &c)
            .on_click(cx.listener(move |f, _, window, cx| f.start_edit(edit.clone(), window, cx)))
    }

    // A page without data: what is missing, and the button that adds it.
    pub(super) fn nothing_el(&self, edit: Edit, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let (text, label) = match edit {
            Edit::Cash(_) => ("No cash accounts yet", "Add account"),
            Edit::Home => ("No home yet", "Add home"),
            Edit::Budget => ("No budget yet", "Add budget"),
            Edit::Pension => ("No pension yet", "Add pension"),
        };
        let add = kit::primary("fn-add", label, "add", &c)
            .on_click(cx.listener(move |f, _, window, cx| f.start_edit(edit.clone(), window, cx)));
        empty_with(text, add, &c)
    }

    pub(super) fn form_el(&self, form: &Form, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let account = match &form.edit {
            Edit::Cash(account) => account.as_ref(),
            _ => None,
        };
        let fields = form.edit.asks().iter().zip(&form.values);
        let lines = (form.edit == Edit::Budget).then(|| self.budget_lines_el(form, cx));
        let error = form
            .error
            .clone()
            .map(|e| div().text_size(tokens::TEXT_SMALL).text_color(c.err).child(e));
        let more = account.filter(|_| !form.saving).map(|_| {
            let me = cx.entity().downgrade();
            let remove = Entry::new("Remove", "trash", move |_, cx| {
                let _ = me.update(cx, |f, cx| {
                    if let Some(form) = f.form() {
                        form.removing = true;
                    }
                    cx.notify();
                });
            });
            menu::more("fn-form-more", vec![remove.danger()])
        });
        let save = if form.saving {
            kit::primary_off("fn-form-save", "Saving…", "check", &c)
        } else {
            kit::primary("fn-form-save", "Save", "check", &c)
                .on_click(cx.listener(|f, _, window, cx| f.save_form(window, cx)))
        };
        let buttons = div()
            .flex()
            .items_center()
            .gap(tokens::SPACE_8)
            .children(more)
            .child(div().flex_1())
            .child(
                kit::button("fn-form-cancel", "Cancel", &c)
                    .on_click(cx.listener(|f, _, window, cx| f.close_form(window, cx))),
            )
            .child(save);
        let ask = account.filter(|_| form.removing).map(|a| {
            dialog::dialog(
                "fn-form-ask",
                format!("Remove {}?", a.name),
                "Its balance leaves your net worth. This cannot be undone.",
                "Remove",
                cx.listener(|f, _: &ClickEvent, window, cx| f.remove_account(window, cx)),
                cx.listener(|f, _: &ClickEvent, _, cx| {
                    if let Some(form) = f.form() {
                        form.removing = false;
                    }
                    cx.notify();
                }),
            )
            .for_good()
        });
        kit::card(&c)
            .gap(tokens::SPACE_12)
            .p(tokens::SPACE_16)
            .children(fields.map(|(ask, input)| field_row(ask, input, &c)))
            .children(lines)
            .children(error)
            .child(buttons)
            .children(ask)
    }

    // The budget's outgoings, each a name and an amount.
    fn budget_lines_el(&self, form: &Form, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let rows = form.lines.iter().enumerate().map(|(i, l)| {
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(div().flex_1().min_w_0().child(Input::new(&l.name)))
                .child(div().flex_none().w(AMOUNT_W).child(Input::new(&l.amount)))
                .child(
                    kit::icon_button(("fn-line-remove", i), "Remove line", "close", &c)
                        .tip("Remove line")
                        .on_click(cx.listener(move |f, _, _, cx| {
                            if let Some(form) = f.form().filter(|form| i < form.lines.len()) {
                                form.lines.remove(i);
                            }
                            cx.notify();
                        })),
                )
        });
        let rows: Vec<Div> = rows.collect();
        let add = kit::action("fn-line-add", "Add line", "add", &c)
            .ml(-tokens::SPACE_8)
            .on_click(cx.listener(|f, _, window, cx| f.add_line(window, cx)));
        div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(section("Outgoings each month", None, &c))
            .children(rows)
            .child(div().flex().child(add))
    }
}

#[cfg(test)]
mod tests {
    // Over the test macro that gpui_kit exports.
    use core::prelude::v1::test;

    use super::*;
    use crate::finance::data::{Budget, BudgetLine, Mortgage, PersonalPage};
    use crate::net::Api;

    fn typed(values: &[&str]) -> Typed {
        Typed {
            values: values.iter().map(ToString::to_string).collect(),
            lines: vec![],
        }
    }

    fn spending() -> CashAccount {
        CashAccount {
            id: "c1".into(),
            name: "Spending".into(),
            bank: "Example Bank".into(),
            balance: 25_000.5,
            as_of: "2026-11-02".into(),
        }
    }

    #[test]
    fn a_number_is_read_as_it_is_written_here() {
        let read = [
            "1 234,50",
            "1\u{a0}234,5",
            "1\u{202f}234.5",
            "−200",
            " 7 ",
            "0,125",
            ".5",
        ]
        .map(number);
        let want = [1234.5, 1234.5, 1234.5, -200.0, 7.0, 0.125, 0.5];
        assert_eq!(read, want.map(Some));
        for text in ["", "12x", "1,234,50", "1.234,50", "inf", "NaN", "-", "5 NOK"] {
            assert_eq!(number(text), None, "{text}");
        }
        // What a field is filled with is read back as it was.
        for n in [3_000_000.0, -1234.5, 5.125, 0.0] {
            assert_eq!(number(&nb(n, 0, PLACES)), Some(n));
            assert_eq!(amount(&nb(n, 0, PLACES)), Some(n));
        }
    }

    #[test]
    fn a_point_before_three_digits_parts_thousands_in_kroner() {
        let cash = |text: &str| {
            let sent = change(&Edit::Cash(None), &typed(&["Savings", "", text, ""])).ok()?;
            sent["balance"].as_f64()
        };
        let line = |text: &str| {
            let lines = vec![TypedLine {
                name: "Food".into(),
                amount: text.into(),
                ..Default::default()
            }];
            let sent = change(&Edit::Budget, &Typed { lines, ..typed(&[""]) }).ok()?;
            sent["lines"][0]["amount"].as_f64()
        };
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/amounts.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let (text, want) = (c["text"].as_str().unwrap(), c["expected"].as_f64());
            assert_eq!(cash(text), want, "{text}");
            assert_eq!(line(text), want, "{text}");
        }
        // The yearly rate and the years left.
        let home = change(&Edit::Home, &typed(&["5.000.000", "", "2.500", "", "5.125", "12.125"])).unwrap();
        assert_eq!(home["propertyValue"], json!(5_000_000.0));
        assert_eq!(home["balance"], json!(2500.0));
        assert_eq!(home["ratePct"], json!(5.125));
        assert_eq!(home["termYears"], json!(12.125));
        let pension = change(&Edit::Pension, &typed(&["", "", "5.125"])).unwrap();
        assert_eq!(pension["ratePct"], json!(5.125));
    }

    #[test]
    fn a_cash_form_sends_what_the_server_expects() {
        let new = Edit::Cash(None);
        let sent = change(&new, &typed(&[" Savings ", "", "1 234,50", ""])).unwrap();
        assert_eq!(
            sent,
            json!({ "kind": "cash", "name": "Savings", "bank": "", "balance": 1234.5 })
        );
        let old = Edit::Cash(Some(spending()));
        let sent = change(&old, &filled(&old, &PersonalData::default())).unwrap();
        assert_eq!(
            sent,
            json!({
                "kind": "cash", "id": "c1", "name": "Spending", "bank": "Example Bank", "balance": 25000.5,
                "asOf": "2026-11-02",
            })
        );
        let wrong = |values: [&str; 4]| change(&new, &typed(&values)).unwrap_err();
        assert_eq!(wrong(["", "", "1", ""]), "Name is needed");
        assert_eq!(wrong(["Savings", "", "", ""]), "Balance is needed");
        assert_eq!(wrong(["Savings", "", "12x", ""]), "Balance must be a number");
        for day in ["22 Dec", "20261222", "2026-02-30"] {
            assert_eq!(wrong(["Savings", "", "1", day]), "As of must be a date, YYYY-MM-DD");
        }
    }

    #[test]
    fn an_emptied_field_is_sent_as_null() {
        let d = PersonalData {
            mortgage: Mortgage {
                property_value: Some(5_000_000.0),
                balance: Some(3_000_000.0),
                rate_pct: Some(5.1),
                term_years: Some(25.0),
                ..Default::default()
            },
            ..Default::default()
        };
        let mut form = filled(&Edit::Home, &d);
        form.values[4] = "4,85".into();
        form.values[5] = String::new();
        assert_eq!(
            change(&Edit::Home, &form).unwrap(),
            json!({
                "kind": "mortgage", "propertyValue": 5_000_000.0, "valueAsOf": null, "balance": 3_000_000.0,
                "asOf": null, "ratePct": 4.85, "termYears": null,
            })
        );
        form.values[4] = "485".into();
        assert_eq!(
            change(&Edit::Home, &form).unwrap_err(),
            "Yearly rate must be a number from 0 to 100"
        );
        let sent = change(&Edit::Pension, &typed(&["400 000", "2026-12-01", "7"])).unwrap();
        assert_eq!(
            sent,
            json!({ "kind": "pension", "balance": 400_000.0, "asOf": "2026-12-01", "ratePct": 7.0 })
        );
    }

    #[test]
    fn a_budget_keeps_the_ids_of_its_lines() {
        let food = BudgetLine {
            id: "b1".into(),
            name: "Food".into(),
            amount: 6000.0,
        };
        let d = PersonalData {
            budget: Budget {
                income: None,
                lines: vec![food],
            },
            ..Default::default()
        };
        let mut form = filled(&Edit::Budget, &d);
        let line = |name: &str, amount: &str| TypedLine {
            id: None,
            name: name.into(),
            amount: amount.into(),
        };
        form.lines.extend([line("Car", "2 500"), line("", " ")]);
        assert_eq!(
            change(&Edit::Budget, &form).unwrap(),
            json!({
                "kind": "budget", "income": null,
                "lines": [{ "id": "b1", "name": "Food", "amount": 6000.0 }, { "name": "Car", "amount": 2500.0 }],
            })
        );
        form.lines.push(line("Phone", ""));
        assert_eq!(change(&Edit::Budget, &form).unwrap_err(), "Phone needs an amount");
        form.lines[3] = line("", "200");
        assert_eq!(change(&Edit::Budget, &form).unwrap_err(), "Every line needs a name");
    }

    #[test]
    fn a_new_amount_gets_todays_date() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../shared/fixtures/amount-day.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in cases {
            let text = |key: &str| c[key].as_str().unwrap();
            let is = |key: &str| c[key].as_bool().unwrap();
            let got = date_for(text("shown"), text("first"), is("changed"), is("chosen"), "2026-12-16");
            assert_eq!(got, text("expected"), "{}", text("name"));
        }
        // All four amounts have a date.
        let dated = [&CASH[..], &HOME, &PENSION].map(|asks| {
            let of = |a: &Ask| a.dated.map(|at| (a.key, asks[at].key));
            asks.iter().filter_map(of).collect::<Vec<_>>()
        });
        assert_eq!(dated[0], [("balance", "asOf")]);
        assert_eq!(dated[1], [("propertyValue", "valueAsOf"), ("balance", "asOf")]);
        assert_eq!(dated[2], [("balance", "asOf")]);
    }

    #[gpui_kit::test]
    fn a_typed_date_stays(cx: &mut TestAppContext) {
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
        });
        let api = Api::new("http://127.0.0.1:9");
        let (page, cx) = cx.add_window_view(|window, cx| Finance::new(api, std::env::temp_dir(), window, cx));
        cx.update(|window, cx| {
            page.update(cx, |f, cx| {
                f.prefs.shown = true;
                f.view = "overview";
                f.page = Some("cash");
                f.personal.data = Some(PersonalPage::default());
                f.start_edit(Edit::Cash(Some(spending())), window, cx);
            });
        });
        let write = |at: usize, text: &str, cx: &mut VisualTestContext| {
            cx.update(|window, cx| {
                page.update(cx, |f, cx| {
                    let input = f.open_form().expect("the form").values[at].clone();
                    input.update(cx, |i, cx| i.focus(window, cx));
                });
            });
            cx.simulate_keystrokes("cmd-a");
            cx.simulate_input(text);
            cx.run_until_parked();
            page.read_with(cx, |f, cx| f.open_form().expect("the form").typed(cx).values[3].clone())
        };
        assert_eq!(write(2, "30 000", cx), today());
        // The old date, typed on purpose.
        write(3, "2026-11-0", cx);
        assert_eq!(write(3, "2026-11-02", cx), "2026-11-02");
        assert_eq!(write(2, "31 000", cx), "2026-11-02");
    }

    #[gpui_kit::test]
    fn a_refused_save_keeps_what_was_typed(cx: &mut TestAppContext) {
        cx.executor().allow_parking();
        cx.update(|cx| {
            gpui_kit::init(cx);
            Theme::follow(WindowAppearance::Dark, cx);
        });
        // Nothing listens there, so every save is refused.
        let api = Api::new("http://127.0.0.1:9");
        let (page, cx) = cx.add_window_view(|window, cx| Finance::new(api, std::env::temp_dir(), window, cx));
        cx.update(|window, cx| {
            page.update(cx, |f, cx| {
                f.prefs.shown = true;
                f.view = "overview";
                f.page = Some("cash");
                f.personal.data = Some(PersonalPage::default());
                f.start_edit(Edit::Cash(None), window, cx);
                let form = f.open_form().expect("the form");
                for (at, text) in [(0, "Savings"), (2, "1 234,50")] {
                    form.values[at].update(cx, |i, cx| i.set_value(text, window, cx));
                }
                f.save_form(window, cx);
                assert!(f.open_form().is_some_and(|form| form.saving));
            });
        });
        cx.run_until_parked();
        page.read_with(cx, |f, cx| {
            let form = f.open_form().expect("the form stays");
            assert!(!form.saving);
            assert!(form.error.as_ref().is_some_and(|e| e.starts_with("Not saved: ")));
            assert_eq!(form.typed(cx).values[..3], ["Savings", "", "1 234,50"]);
        });
        // The page is left and opened again.
        page.update(cx, |f, cx| {
            f.open_page(None, cx);
            assert!(f.open_form().is_none());
            f.open_page(Some("cash"), cx);
            assert!(f.open_form().is_some());
        });
        // The next answer is a yes.
        let data = PersonalData {
            cash: vec![spending()],
            ..Default::default()
        };
        cx.update(|window, cx| {
            page.update(cx, |f, cx| {
                if let Some(form) = f.form() {
                    form.saving = true;
                }
                f.change_answered("cash", Ok(data.clone()), window, cx);
                assert!(f.forms.is_empty());
                assert_eq!(f.personal.data.as_ref().map(|p| &p.data), Some(&data));
            });
        });
    }
}
