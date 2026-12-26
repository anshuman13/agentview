// Requests that get one reply: who gets it, its page and the sending. The phone has the same in SameAsk.kt and
// SameSend.kt; both run `shared/fixtures/same-ask.json`.
use std::collections::HashSet;
use std::rc::Rc;

use gpui_kit::prelude::*;
use gpui_kit::*;
use hubstore::sync::{Row, text};
use serde::Deserialize;
use serde_json::json;

use super::first::{focus_of, made_at};
use super::send::{Stage, can_reply};
use super::top::{Look, foot, is_ask, press, reply_card, shown, small};
use super::{Home, Said, View, list};
use crate::format::plural;
use crate::hub::rows::{deleted, key, who};
use crate::store::UNDO;
use crate::theme::tokens::Colors;
use crate::theme::{keys, kit, tokens};
use crate::time::at_time;

// Kept on a request you left out, so the hub puts it together with no others.
const ALONE: &str = "{\"alone\":1}";
// One reply is a run of its own on the hub, so of many only a few go at once.
const AT_ONCE: usize = 4;
const WHERE_W: Pixels = px(200.);
const STATE_W: Pixels = px(110.);

// What the hub puts in same_ask. `more`: this one asks for something else too.
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub struct SameAsk {
    key: String,
    pub name: String,
    pub ask: String,
    pub reply: String,
    more: i64,
}

impl SameAsk {
    pub fn parse(s: &str) -> Option<Self> {
        let same: Self = serde_json::from_str(s).ok()?;
        (!same.key.is_empty() && !same.reply.trim().is_empty()).then_some(same)
    }
}

pub struct Asker {
    pub key: String,
    pub who: String,
    pub same: SameAsk,
}

// `send` gets the reply, `more` is answered on its own right after it.
pub struct Group {
    pub same: SameAsk,
    pub send: Vec<Asker>,
    pub more: Vec<Asker>,
}

impl Group {
    pub fn key(&self) -> String {
        format!("same:{}", self.same.key)
    }

    fn names(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for a in self.send.iter().chain(&self.more) {
            if !out.contains(&a.who.as_str()) {
                out.push(&a.who);
            }
        }
        out
    }

    pub fn people(&self) -> String {
        names_line(&self.names())
    }

    pub fn count(&self) -> String {
        const WORDS: [&str; 10] = [
            "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
        ];
        let n = self.names().len();
        WORDS
            .get(n.wrapping_sub(1))
            .map_or_else(|| n.to_string(), |w| (*w).to_owned())
    }
}

fn names_line(names: &[&str]) -> String {
    match names {
        [] => String::new(),
        [one] => (*one).to_owned(),
        [first @ .., last] if first.len() < 4 => format!("{} and {last}", first.join(", ")),
        _ => format!("{} and others", names[..3].join(", ")),
    }
}

pub fn groups(rows: Vec<Asker>) -> Vec<Group> {
    let mut out: Vec<Group> = Vec::new();
    for a in rows {
        let at = out.iter().position(|g| g.same.key == a.same.key).unwrap_or_else(|| {
            out.push(Group {
                same: a.same.clone(),
                send: Vec::new(),
                more: Vec::new(),
            });
            out.len() - 1
        });
        let list = if a.same.more == 1 {
            &mut out[at].more
        } else {
            &mut out[at].send
        };
        list.push(a);
    }
    // A reply to one person is that person's own.
    out.retain(|g| g.send.iter().any(|a| a.who != g.send[0].who));
    for g in &mut out {
        g.same = g.send[0].same.clone();
    }
    out
}

// A group with its rows in the hub copy.
pub struct SameRows {
    pub group: Group,
    pub send: Vec<Row>,
    pub more: Vec<Row>,
}

impl SameRows {
    pub fn why(&self) -> Option<String> {
        self.send.iter().find_map(|r| focus_of(r)?.why)
    }

    pub fn by(&self) -> Option<i64> {
        self.send.iter().filter_map(|r| focus_of(r)?.by).min()
    }

    pub fn at(&self) -> i64 {
        self.send.iter().map(made_at).max().unwrap_or(0)
    }

    pub fn all(&self) -> Vec<Row> {
        self.send.iter().chain(&self.more).cloned().collect()
    }
}

// One you put off on its own is not in its group. `gone`: those whose reply is on its way.
pub fn same_rows(items: &[Row], gone: &HashSet<String>, now: i64) -> Vec<SameRows> {
    let here = |r: &&Row| {
        !text(r, "same_ask").is_empty()
            && !deleted(r)
            && is_ask(r)
            && !gone.contains(&key(r))
            && at_time(r.get("snoozed_until")).is_none_or(|t| t <= now)
    };
    let mut rows: Vec<&Row> = items.iter().filter(here).collect();
    rows.sort_by_key(|r| made_at(r));
    let asker = |r: &&Row| {
        Some(Asker {
            key: key(r),
            who: who(r).to_owned(),
            same: SameAsk::parse(text(r, "same_ask"))?,
        })
    };
    let of = |list: &[Asker]| -> Vec<Row> {
        let find = |a: &Asker| rows.iter().find(|r| key(r) == a.key).map(|r| (*r).clone());
        list.iter().filter_map(find).collect()
    };
    let all = groups(rows.iter().filter_map(asker).collect());
    all.into_iter()
        .map(|group| SameRows {
            send: of(&group.send),
            more: of(&group.more),
            group,
        })
        .collect()
}

// One reply on its way to several people. The page shows it while their requests close one by one.
pub struct Batch {
    pub key: String,
    same: SameAsk,
    steps: Vec<(Row, Stage)>,
    // Those you left out, as they were.
    out: Vec<Row>,
    // Undo is over.
    due: bool,
    // Its Undo went along when the page was left.
    told: bool,
    _wait: Task<()>,
}

impl Batch {
    // Whose reply is on its way. One that is out is in `Home::sent`, until the hub closed the request.
    pub fn leaving(&self) -> impl Iterator<Item = String> + '_ {
        let gone = |s: &&(Row, Stage)| matches!(s.1, Stage::Waits | Stage::Goes);
        self.steps.iter().filter(gone).map(|s| key(&s.0))
    }

    pub fn failed(&self) -> Vec<&Row> {
        let failed = |s: &&(Row, Stage)| matches!(s.1, Stage::Failed(_));
        self.steps.iter().filter(failed).map(|s| &s.0).collect()
    }

    fn is_done(&self) -> bool {
        self.steps.iter().all(|s| s.1 == Stage::Sent)
    }

    // The next one to post, while fewer than a few are on their way.
    fn next(&mut self) -> Option<Row> {
        let going = self.steps.iter().filter(|s| s.1 == Stage::Goes).count();
        if !self.due || going >= AT_ONCE {
            return None;
        }
        let next = self.steps.iter_mut().find(|s| s.1 == Stage::Waits)?;
        next.1 = Stage::Goes;
        Some(next.0.clone())
    }
}

fn place_of(r: &Row) -> String {
    match text(r, "people").split(" · ").nth(1).unwrap_or_default().trim() {
        "DM" => "Direct message".into(),
        place => place.to_owned(),
    }
}

// "Alan did not get the reply", for a page that does not show it.
fn not_sent(failed: &[&Row]) -> Option<String> {
    let names: Vec<&str> = failed.iter().map(|r| who(r)).collect();
    (!names.is_empty()).then(|| format!("{} did not get the reply", names_line(&names)))
}

fn stays(failed: &[&Row]) -> Option<String> {
    let names: Vec<&str> = failed.iter().map(|r| who(r)).collect();
    match names[..] {
        [] => None,
        [one] => Some(format!("{one}’s reply stays here until it is sent.")),
        _ => Some(format!(
            "The replies to {} stay here until they are sent.",
            names_line(&names)
        )),
    }
}

impl Home {
    pub(super) fn leaving(&self) -> HashSet<String> {
        let out = self.batches.iter().flat_map(Batch::leaving);
        out.chain(self.sent.iter().cloned()).collect()
    }

    pub(super) fn open_same(&mut self, k: String, window: &mut Window, cx: &mut Context<Self>) {
        // The same people may ask again after all of them got a reply.
        self.batches.retain(|b| b.key != k || !b.is_done());
        self.left.clear();
        self.open = k;
        self.show(super::View::Same, window, cx);
    }

    fn batch(&mut self, k: &str) -> Option<&mut Batch> {
        self.batches.iter_mut().find(|b| b.key == k)
    }

    fn wait(k: String, cx: &mut Context<Self>) -> Task<()> {
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(UNDO).await;
            let _ = this.update(cx, |h, cx| {
                if let Some(b) = h.batch(&k) {
                    b.due = true;
                }
                h.post_next(&k, cx);
            });
        })
    }

    pub(super) fn send_all(&mut self, g: SameRows, cx: &mut Context<Self>) {
        let k = g.group.key();
        let (out, to): (Vec<Row>, Vec<Row>) = g.send.into_iter().partition(|r| self.left.contains(&key(r)));
        if to.is_empty() {
            return;
        }
        for r in &out {
            self.edit(r, json!({ "same_ask": ALONE }), cx);
        }
        self.batches.retain(|b| b.key != k);
        self.batches.push(Batch {
            _wait: Self::wait(k.clone(), cx),
            key: k,
            same: g.group.same,
            steps: to.into_iter().map(|r| (r, Stage::Waits)).collect(),
            out,
            due: false,
            told: false,
        });
        cx.notify();
    }

    fn sees_batch(&self, k: &str, cx: &App) -> bool {
        // The chats are not known away from Home.
        self.view == View::Same && self.open == k && self.needs.read(cx).calls().is_some()
    }

    // A reply that still waits for its Undo takes it along when its page is left.
    pub(super) fn say_leaving(&mut self, cx: &mut Context<Self>) {
        let waits = |b: &&Batch| !b.due && !b.told && !self.sees_batch(&b.key, cx);
        let Some(k) = self.batches.iter().find(waits).map(|b| b.key.clone()) else {
            return;
        };
        let Some(b) = self.batch(&k) else { return };
        b.told = true;
        let names: Vec<&str> = b.steps.iter().map(|s| who(&s.0)).collect();
        let text = format!("The reply goes to {}", names_line(&names));
        let home = cx.weak_entity();
        let back = move |cx: &mut App| {
            let _ = home.update(cx, |h, cx| h.undo_all(&k, cx));
        };
        cx.emit(Said {
            text,
            back: Some(Rc::new(back)),
        });
    }

    // Says who did not get the reply, when its page is not there to say it.
    fn say_failed(&self, k: &str, cx: &mut Context<Self>) {
        let Some(b) = self.batches.iter().find(|b| b.key == k) else {
            return;
        };
        if b.leaving().next().is_some() || self.sees_batch(k, cx) {
            return;
        }
        if let Some(text) = not_sent(&b.failed()) {
            cx.emit(Said { text, back: None });
        }
    }

    // Why the reply of this request did not go out with the others.
    pub(super) fn failed_why(&self, row: &str) -> Option<&str> {
        let steps = self.batches.iter().flat_map(|b| &b.steps);
        steps.filter(|s| key(&s.0) == row).find_map(|s| match &s.1 {
            Stage::Failed(why) => Some(why.as_str()),
            _ => None,
        })
    }

    // It is sent on its own now.
    pub(super) fn forget_failed(&mut self, row: &str) {
        for b in &mut self.batches {
            b.steps.retain(|s| key(&s.0) != row || !matches!(s.1, Stage::Failed(_)));
        }
    }

    fn undo_all(&mut self, k: &str, cx: &mut Context<Self>) {
        let Some(at) = self.batches.iter().position(|b| b.key == k && !b.due) else {
            let text = "The reply is already on its way".into();
            cx.emit(Said { text, back: None });
            return;
        };
        let b = self.batches.remove(at);
        for r in &b.out {
            self.edit(r, json!({ "same_ask": r.get("same_ask") }), cx);
        }
        cx.notify();
    }

    fn retry_all(&mut self, k: &str, cx: &mut Context<Self>) {
        let wait = Self::wait(k.to_owned(), cx);
        // One that got its answer in another way meanwhile gets no second one.
        let items = self.hub.read(cx).rows("items");
        let open = items.iter().filter(|r| !deleted(r) && can_reply(r)).map(key);
        let open: HashSet<String> = open.filter(|k| !self.sent.contains(k)).collect();
        if let Some(b) = self.batch(k) {
            b.steps
                .retain(|s| !matches!(s.1, Stage::Failed(_)) || open.contains(&key(&s.0)));
            for s in &mut b.steps {
                if matches!(s.1, Stage::Failed(_)) {
                    s.1 = Stage::Waits;
                }
            }
            (b.due, b.told) = (false, false);
            b._wait = wait;
        }
        cx.notify();
    }

    fn post_next(&mut self, k: &str, cx: &mut Context<Self>) {
        let api = self.hub.read(cx).api();
        while let Some(b) = self.batch(k) {
            let body = b.same.reply.clone();
            let Some(row) = b.next() else { break };
            let (api, k) = (api.clone(), k.to_owned());
            cx.spawn(async move |this, cx| {
                let ask = row.clone();
                let got = cx
                    .background_executor()
                    .spawn(async move { api.hub_reply(&ask, &body, true) });
                let got = got.await;
                let _ = this.update(cx, |h, cx| h.posted(&k, &row, got, cx));
            })
            .detach();
        }
        cx.notify();
    }

    fn posted(&mut self, k: &str, row: &Row, got: Result<(), String>, cx: &mut Context<Self>) {
        let Some(b) = self.batch(k) else { return };
        let reply = b.same.reply.clone();
        let step = b.steps.iter_mut().find(|s| key(&s.0) == key(row));
        let failed = got.is_err();
        if let Some(step) = step {
            step.1 = got.map_or_else(Stage::Failed, |()| Stage::Sent);
        }
        if failed {
            // The one that did not go out keeps this reply.
            self.edit(row, json!({ "draft": reply }), cx);
        } else {
            self.sent.push(key(row));
            self.forget_sent(key(row), cx);
        }
        self.post_next(k, cx);
        if failed {
            self.say_failed(k, cx);
        }
        self.hub.update(cx, |h, cx| h.sync(cx));
    }

    pub(super) fn same_page(&self, now: i64, c: &Colors, cx: &mut Context<Self>) -> (String, Option<AnyElement>, Div) {
        if let Some(b) = self.batches.iter().find(|b| b.key == self.open) {
            return self.sent_page(b, c, cx);
        }
        let items = self.hub.read(cx).rows("items");
        let all = same_rows(items, &self.leaving(), now);
        let Some(g) = all.into_iter().find(|g| g.group.key() == self.open) else {
            let page = list::column().child(kit::title("Nobody waits for this reply", c));
            return ("One reply".into(), None, page);
        };
        let send = g.send.iter().map(|r| self.person(r, c, cx));
        let more = g.more.iter().map(|r| {
            let cells = line(kit::check(false, c).opacity(0.4), r, "Asks for more".into(), c);
            list::lined(kit::still_row(id("person", r)).child(cells), c)
        });
        let rows: Vec<AnyElement> = send.chain(more).collect();
        let to = g.send.iter().filter(|r| !self.left.contains(&key(r))).count();
        let label = match to {
            1 => "Send to 1 person".to_owned(),
            n => format!("Send to {n} people"),
        };
        let page = sheet(&g.group.same, heads(false, c), rows, c);
        let name = g.group.same.name.clone();
        let k = self.open.clone();
        let button = if to == 0 {
            kit::primary_off("home-send-all", label, "", c).into_any_element()
        } else {
            press("home-send-all", label, Look::Filled, false, c, cx, move |h, _, cx| {
                let gone = h.leaving();
                let all = same_rows(h.hub.read(cx).rows("items"), &gone, now);
                if let Some(g) = all.into_iter().find(|g| g.group.key() == k) {
                    h.send_all(g, cx);
                }
            })
        };
        (name, Some(button), page)
    }

    // Space or a click leaves the person out, or takes them in again.
    fn person(&self, r: &Row, c: &Colors, cx: &mut Context<Self>) -> AnyElement {
        let k = key(r);
        let on = !self.left.contains(&k);
        let row = keys::stop(kit::row(id("person", r), c), c, cx)
            .child(line(kit::check(on, c), r, place_of(r), c))
            .on_click(cx.listener(move |h, _, _, cx| {
                if !h.left.remove(&k) {
                    h.left.insert(k.clone());
                }
                cx.notify();
            }));
        list::lined(row, c)
    }

    fn sent_page(&self, b: &Batch, c: &Colors, cx: &mut Context<Self>) -> (String, Option<AnyElement>, Div) {
        let rows = b.steps.iter().map(|(r, stage)| {
            let (said, tone) = match stage {
                Stage::Waits if !b.due => (format!("In {} seconds", UNDO.as_secs()), c.fg_muted),
                Stage::Waits | Stage::Goes => ("Sending".into(), c.fg_muted),
                Stage::Sent => ("Sent".into(), c.fg_muted),
                Stage::Failed(_) => ("Not sent".into(), c.err),
            };
            let cells = line(div(), r, place_of(r), c).child(small(said, tone).flex_none().w(STATE_W));
            list::lined(kit::still_row(id("person", r)).child(cells), c)
        });
        let rows = rows.collect();
        let failed = b.failed();
        let going = b.steps.iter().any(|s| matches!(s.1, Stage::Waits | Stage::Goes));
        let k = b.key.clone();
        let button = if !b.due {
            Some(press(
                "home-undo",
                "Undo",
                Look::Outlined,
                false,
                c,
                cx,
                move |h, _, cx| h.undo_all(&k, cx),
            ))
        } else if !going && !failed.is_empty() {
            Some(press(
                "home-send-all",
                "Retry",
                Look::Filled,
                false,
                c,
                cx,
                move |h, _, cx| h.retry_all(&k, cx),
            ))
        } else {
            None
        };
        let left = stays(&failed).map(|t| small(t, c.fg_muted).pt(tokens::SPACE_12));
        let page = sheet(&b.same, heads(true, c), rows, c).children(left);
        (b.same.name.clone(), button, page)
    }

    // Several people as the one thing on Home.
    pub(super) fn same_top(&self, g: &SameRows, rests: bool, c: &Colors, cx: &mut Context<Self>) -> Div {
        let count = format!("{} people ask the same.", g.group.count());
        let line = match g.why() {
            Some(why) => format!("{count} {}", super::first::sentence(&why)),
            None => count,
        };
        let name = g.group.same.name.clone();
        let later = self.later("home-later", Vec::new(), name, g.all(), g.by(), cx);
        let k = g.group.key();
        let read = press(
            "home-read",
            "Read the reply",
            Look::Filled,
            rests,
            c,
            cx,
            move |h, window, cx| h.open_same(k.clone(), window, cx),
        );
        super::top::words(g.group.same.ask.clone(), line, c)
            .child(small(g.group.people(), c.fg_muted).pt(tokens::SPACE_4))
            .children(self.why_failed(g.send.iter(), c))
            .child(foot(later.into_iter().chain([read])))
    }

    pub(super) fn why_failed<'a>(&self, mut rows: impl Iterator<Item = &'a Row>, c: &Colors) -> Option<Div> {
        let why = rows.find_map(|r| self.failed_why(&key(r)))?;
        Some(small(format!("Not sent: {why}"), c.err).pt(tokens::SPACE_8))
    }

    pub(super) fn batches_state(&self) -> serde_json::Value {
        let of = |b: &Batch| json!({ "key": b.key, "due": b.due, "people": plural(b.steps.len(), "person") });
        json!(self.batches.iter().map(of).collect::<Vec<_>>())
    }
}

fn id(part: &str, r: &Row) -> ElementId {
    ElementId::Name(format!("home-{part}-{}", key(r)).into())
}

fn line(tick: impl IntoElement, r: &Row, place: String, c: &Colors) -> Div {
    div()
        .flex()
        .flex_1()
        .min_w_0()
        .items_center()
        .gap(tokens::SPACE_12)
        .child(div().flex_none().w(px(18.)).child(tick))
        .child(kit::cut(who(r).to_owned()).flex_1().min_w_0())
        .child(div().flex_none().w(WHERE_W).child(small(place, c.fg_muted).truncate()))
}

fn heads(sent: bool, c: &Colors) -> Div {
    let head = div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_12)
        .pt(tokens::SPACE_24)
        .pb(tokens::SPACE_4)
        .child(div().flex_none().w(px(18.)))
        .child(small("Person", c.fg_muted).flex_1())
        .child(small("Where", c.fg_muted).flex_none().w(WHERE_W));
    if sent {
        head.child(small("Goes out", c.fg_muted).flex_none().w(STATE_W))
    } else {
        head
    }
}

fn sheet(same: &SameAsk, heads: Div, rows: Vec<AnyElement>, c: &Colors) -> Div {
    list::column()
        .child(kit::title(same.ask.clone(), c))
        .child(reply_card("Each of them gets this", c).child(shown(&same.reply)))
        .child(heads)
        .children(rows)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use gpui_kit::Task;
    use hubstore::sync::text;
    use serde_json::json;

    use super::{AT_ONCE, Batch, SameAsk, Stage, key, not_sent, stays};

    fn batch(n: usize) -> Batch {
        let row = |i: usize| {
            let r = json!({ "profile": "work", "id": format!("p{i}"), "people": format!("Person{i} · #design"), "source": "slack" });
            (r.as_object().unwrap().clone(), Stage::Waits)
        };
        Batch {
            key: "same:k".into(),
            same: SameAsk::default(),
            steps: (0..n).map(row).collect(),
            out: Vec::new(),
            due: true,
            told: false,
            _wait: Task::ready(()),
        }
    }

    // Posts all that wait, a few at a time, and says how many were on their way at most.
    fn post(b: &mut Batch, fails: &str) -> (Vec<String>, usize) {
        let (mut posted, mut most, mut going) = (Vec::new(), 0, Vec::new());
        loop {
            going.extend(std::iter::from_fn(|| b.next()));
            most = most.max(going.len());
            let Some(row) = going.pop() else {
                return (posted, most);
            };
            let step = b.steps.iter_mut().find(|s| key(&s.0) == key(&row)).unwrap();
            step.1 = if text(&row, "id") == fails {
                Stage::Failed("Slack did not take the reply".into())
            } else {
                Stage::Sent
            };
            posted.push(key(&row));
        }
    }

    #[test]
    fn nobody_gets_the_reply_before_undo_is_over() {
        let mut b = batch(3);
        b.due = false;
        assert!(b.next().is_none());
        assert_eq!(b.leaving().count(), 3);
    }

    #[test]
    fn each_of_a_hundred_gets_it_once() {
        let mut b = batch(100);
        let (posted, most) = post(&mut b, "");
        let once: HashSet<&String> = posted.iter().collect();
        assert_eq!((posted.len(), once.len(), most), (100, 100, AT_ONCE));
        assert!(b.is_done());
    }

    #[test]
    fn one_that_failed_stays_and_only_it_goes_again() {
        let mut b = batch(3);
        post(&mut b, "p1");
        assert_eq!(b.leaving().count(), 0);
        assert_eq!(
            stays(&b.failed()).unwrap(),
            "Person1’s reply stays here until it is sent."
        );
        assert_eq!(not_sent(&b.failed()).unwrap(), "Person1 did not get the reply");
        b.steps[1].1 = Stage::Waits;
        assert_eq!(post(&mut b, "").0, ["work:p1"]);
    }
}
