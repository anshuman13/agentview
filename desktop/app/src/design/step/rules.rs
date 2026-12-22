// What the design beside a chat says and shows. What a build does with an answer is the server's
// (`server/src/session/build/designActs.ts`); nothing here changes that.
use crate::protocol::{BuildDesign, BuildRun, DesignNote, DesignScreen, DesignStage, DesignVersion, ScreenVersion};

// The least width of the chat beside the design, and of the design.
const CHAT_MIN: f32 = 380.;
const AREA_MIN: f32 = 560.;
const CHAT_MAX: f32 = 520.;
// How close to a pin a click opens its note, in percent of the page.
const NEAR: f64 = 1.5;

pub const STEPS: [(DesignStage, &str); 4] = [
    (DesignStage::Design, "Design"),
    (DesignStage::Spec, "Spec"),
    (DesignStage::Build, "Build"),
    (DesignStage::Compare, "Compare"),
];

// The chat's width beside the design, none when only one of them fits.
pub fn chat_width(room: f32) -> Option<f32> {
    (room >= CHAT_MIN + AREA_MIN).then(|| (room * 3. / 10.).clamp(CHAT_MIN, CHAT_MAX))
}

// The design has a place beside the chat: the choice waits, or there are screens to show.
pub fn has_place(d: &BuildDesign) -> bool {
    let designs = d.path.as_deref() == Some("design") && d.screens.iter().any(|s| s.designed);
    matches!(d.step, DesignStage::Choose | DesignStage::Compare) || designs
}

// It opens by itself while an answer to it is next; the build's own list is what counts after that.
pub fn opens(step: DesignStage) -> bool {
    !matches!(step, DesignStage::Build | DesignStage::Done)
}

pub fn order(step: DesignStage) -> usize {
    match step {
        DesignStage::Choose | DesignStage::Design => 0,
        DesignStage::Spec => 1,
        DesignStage::Build => 2,
        DesignStage::Compare => 3,
        DesignStage::Done => 4,
    }
}

// "5 screens: 2 new, 2 new layouts, 1 small change"
pub fn counted(screens: &[DesignScreen]) -> String {
    let count = |change: &str| screens.iter().filter(|s| s.change == change).count();
    let part = |n: usize, one: &str, many: &str| (n > 0).then(|| format!("{n} {}", if n == 1 { one } else { many }));
    let parts: Vec<String> = [
        part(count("new"), "new", "new"),
        part(count("layout"), "new layout", "new layouts"),
        part(count("small"), "small change", "small changes"),
    ]
    .into_iter()
    .flatten()
    .collect();
    match screens.len() {
        0 => String::new(),
        1 => format!("1 screen: {}", parts.join(", ")),
        n => format!("{n} screens: {}", parts.join(", ")),
    }
}

// What you picked in the window and the server does not show yet: a screen, and one of its versions.
pub type Pick = Option<(String, Option<u32>)>;

// What the area shows of a screen.
#[derive(Debug, Clone, PartialEq)]
pub enum Body {
    Choose,
    // The built screens beside their designs.
    Compare,
    // An agent draws it.
    Drawing(u32),
    // The turn that drew it did not finish.
    Unfinished(u32),
    Version(DesignVersion),
    // Nothing drawn yet.
    Empty,
}

pub fn screen<'a>(d: &'a BuildDesign, pick: &Pick) -> Option<&'a DesignScreen> {
    let named = |id: &str| d.screens.iter().find(|s| s.id == id && s.designed);
    let picked = pick.as_ref().and_then(|(id, _)| named(id));
    let shown = d.shown.as_ref();
    // Of a first draft nothing is on show, and the screen drawn next to the one on show is what you wait for.
    let shown = shown.filter(|s| d.drawing.is_empty() || d.drawing.iter().any(|x| x.screen == s.screen));
    picked
        .or_else(|| shown.and_then(|s| named(&s.screen)))
        .or_else(|| d.drawing.first().and_then(|s| named(&s.screen)))
        .or_else(|| d.screens.iter().find(|s| s.designed))
}

// The version of a screen that is looked at, also while its next one is drawn.
pub fn version<'a>(d: &BuildDesign, s: &'a DesignScreen, pick: &Pick) -> Option<&'a DesignVersion> {
    let picked = pick.as_ref().filter(|(id, _)| *id == s.id).and_then(|(_, v)| *v);
    let shown = d.shown.as_ref().filter(|x| x.screen == s.id).map(|x| x.version);
    let n = picked.or(shown).or(s.approved);
    n.and_then(|n| s.versions.iter().find(|v| v.version == n))
        .or_else(|| s.versions.last())
}

// The version of this screen that is drawn, or was not finished.
pub fn drawn(d: &BuildDesign, s: &DesignScreen) -> Option<u32> {
    d.drawing.iter().find(|x| x.screen == s.id).map(|x| x.version)
}

pub fn body(d: &BuildDesign, running: bool, pick: &Pick) -> Body {
    match d.step {
        DesignStage::Choose => return Body::Choose,
        DesignStage::Compare => return Body::Compare,
        _ => {}
    }
    let Some(s) = screen(d, pick) else { return Body::Empty };
    // A version you click stays on show while the next one is drawn.
    let looks = pick.as_ref().is_some_and(|(id, v)| *id == s.id && v.is_some());
    match (drawn(d, s), version(d, s, pick)) {
        (Some(n), None) if running => Body::Drawing(n),
        (Some(n), None) => Body::Unfinished(n),
        (Some(n), Some(_)) if !looks && running => Body::Drawing(n),
        (Some(n), Some(_)) if !looks => Body::Unfinished(n),
        (_, Some(v)) => Body::Version(v.clone()),
        (None, None) => Body::Empty,
    }
}

// The state a version is shown in: the one picked, or its first when it has no such state.
pub fn state(v: &DesignVersion, picked: &str) -> String {
    let own = v.states.iter().find(|s| *s == picked).or(v.states.first());
    own.cloned().unwrap_or_else(|| "filled".to_owned())
}

pub fn notes(s: &DesignScreen, version: u32) -> &[DesignNote] {
    let own = s.notes.iter().find(|n| n.version == version);
    own.map_or(&[], |n| &n.notes)
}

// The note whose pin a click on this spot means.
pub fn near(notes: &[DesignNote], state: &str, x: f64, y: f64) -> Option<usize> {
    let close = |n: &DesignNote| n.state == state && (n.x - x).abs() <= NEAR && (n.y - y).abs() <= NEAR;
    notes.iter().rposition(close)
}

// The notes with this one written: a new one last, and a note without text goes.
pub fn written(notes: &[DesignNote], at: Option<usize>, note: DesignNote) -> Vec<DesignNote> {
    let mut all = notes.to_vec();
    match at.filter(|i| *i < all.len()) {
        Some(i) if note.text.is_empty() => drop(all.remove(i)),
        Some(i) => all[i].text = note.text,
        None if note.text.is_empty() => {}
        None => all.push(note),
    }
    all
}

pub fn foot(d: &BuildDesign, running: bool) -> String {
    let designed = d.screens.iter().filter(|s| s.designed);
    let (n, yes) = designed.fold((0, 0), |(n, yes), s| (n + 1, yes + usize::from(s.approved.is_some())));
    let all = if n == 1 {
        "The screen is approved".to_owned()
    } else {
        format!("All {n} screens are approved")
    };
    match d.step {
        DesignStage::Design if n == 1 && yes == 0 => "Not approved yet. The spec starts when it is.".into(),
        DesignStage::Design => format!("{yes} of {n} screens approved. The spec starts when all are."),
        DesignStage::Spec if running => format!("{all}. The spec is being written."),
        DesignStage::Spec => format!("{all}. Build all starts the build."),
        _ => format!("{all}."),
    }
}

// A turn of the design step or of the spec ended without what it was for, and the body does not say so.
pub fn is_stuck(d: &BuildDesign, run: &BuildRun) -> bool {
    let asks = ["Look at ", "Approve the spec"].iter().any(|w| run.why.starts_with(w));
    let step = matches!(d.step, DesignStage::Design | DesignStage::Spec);
    step && d.drawing.is_empty() && run.state == "paused" && !asks
}

// Whether what is typed asks for the next version. An approval or a command is for the server to read.
pub fn asks_for_version(text: &str) -> bool {
    let text = text.trim_start();
    let approves = text.get(..7).is_some_and(|s| s.eq_ignore_ascii_case("approve"));
    !approves && !text.starts_with('/')
}

// A version's card in the chat.
#[derive(Debug, Clone, PartialEq)]
pub struct Card {
    pub at: ScreenVersion,
    pub title: String,
    pub right: &'static str,
    pub summary: String,
    pub shown: bool,
}

// The cards of every version, each with the number of the last row whose time is before it. `rows` are the times of
// the chat's rows; a version older than the first of them has no card while older rows are not `whole`.
pub fn cards(d: &BuildDesign, pick: &Pick, rows: &[i64], whole: bool) -> Vec<(usize, Card)> {
    let mut all: Vec<(&DesignScreen, &DesignVersion)> = d
        .screens
        .iter()
        .flat_map(|s| s.versions.iter().map(move |v| (s, v)))
        .collect();
    all.sort_by(|a, b| a.1.at.total_cmp(&b.1.at));
    let several = d.screens.iter().filter(|s| s.designed).count() > 1;
    let on = screen(d, pick).and_then(|s| Some((s.id.as_str(), version(d, s, pick)?.version)));
    let card = |s: &DesignScreen, v: &DesignVersion| Card {
        at: ScreenVersion {
            screen: s.id.clone(),
            version: v.version,
        },
        title: if several {
            format!("{} · Version {}", s.name, v.version)
        } else {
            format!("Version {}", v.version)
        },
        right: match v.version {
            n if s.approved == Some(n) => "approved",
            1 => "first idea",
            _ => "",
        },
        summary: v.summary.clone(),
        shown: on == Some((s.id.as_str(), v.version)),
    };
    let place = |v: &DesignVersion| {
        let before = rows.iter().rposition(|at| *at as f64 <= v.at);
        before.or_else(|| (whole && !rows.is_empty()).then_some(0))
    };
    all.into_iter()
        .filter_map(|(s, v)| Some((place(v)?, card(s, v))))
        .collect()
}

// The line above the chat's box while the design is closed: whether it needs you, and what it says after "Design".
pub fn line(d: &BuildDesign, run: &BuildRun) -> (bool, String) {
    let waits = run.state == "paused" && run.next_at.is_none() && run.why != "Paused by you";
    let says = match (run.state.as_str(), d.drawing.as_slice()) {
        ("paused", _) => run.why.clone(),
        ("running", [one]) => format!("Drawing version {}", one.version),
        ("running", [_, _, ..]) => format!("Drawing {} screens", d.drawing.len()),
        _ => String::new(),
    };
    let parts = [d.title.as_str(), says.as_str()];
    let said: Vec<&str> = parts.into_iter().filter(|p| !p.is_empty()).collect();
    (waits, said.join(" · "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn screens() -> Value {
        let version = |n: u32, at: u32| json!({ "version": n, "at": at, "summary": "A list", "states": ["filled", "empty"], "file": format!("work-v{n}.html") });
        json!([
            { "id": "work", "name": "Work", "app": "desktop", "change": "new", "why": "", "designed": true,
                "versions": [version(1, 100), version(2, 300)], "notes": [{ "version": 2, "notes": [
                    { "state": "empty", "x": 50.0, "y": 20.5, "under": "Add", "text": "One button" }] }] },
            { "id": "phone", "name": "Work on the phone", "app": "phone", "change": "layout", "why": "", "designed": true,
                "versions": [version(1, 200)], "approved": 1, "notes": [] },
            { "id": "row", "name": "Sidebar", "app": "desktop", "change": "small", "why": "", "designed": false,
                "versions": [], "notes": [] },
        ])
    }

    fn design(more: Value) -> BuildDesign {
        let mut v = json!({ "run": "r1", "slug": "work", "title": "Work page", "at": 1, "step": "design",
            "path": "design", "reason": "1 new screen", "screens": screens(),
            "shown": { "screen": "work", "version": 2 } });
        v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        serde_json::from_value(v).unwrap()
    }

    fn drawing() -> Value {
        json!({ "drawing": [{ "screen": "work", "version": 3 }] })
    }

    fn number(b: Body) -> u32 {
        match b {
            Body::Version(v) => v.version,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_chat_keeps_its_width_or_leaves_its_place() {
        assert_eq!(chat_width(1140.), Some(380.));
        assert_eq!(chat_width(1600.), Some(480.));
        assert_eq!(chat_width(939.), None);
    }

    #[test]
    fn a_drawing_shows_until_you_look_at_an_older_version() {
        assert_eq!(number(body(&design(json!({})), false, &None)), 2);
        let d = design(drawing());
        assert_eq!(body(&d, true, &None), Body::Drawing(3));
        assert_eq!(body(&d, false, &None), Body::Unfinished(3));
        assert_eq!(number(body(&d, true, &Some(("work".into(), Some(1))))), 1);
        // The tab of another screen has its own.
        assert_eq!(number(body(&d, true, &Some(("phone".into(), None)))), 1);
        // The first drafts, before anything is on show.
        let mut first = design(json!({ "shown": null, "drawing": [{ "screen": "phone", "version": 1 }] }));
        first.screens.iter_mut().for_each(|s| s.versions.clear());
        assert_eq!(body(&first, true, &None), Body::Drawing(1));
        assert_eq!(body(&first, true, &Some(("work".into(), None))), Body::Empty);
    }

    #[test]
    fn a_state_the_version_lacks_is_its_first() {
        let d = design(json!({}));
        let v = &d.screens[0].versions[0];
        assert_eq!([state(v, "empty"), state(v, "failed")], ["empty", "filled"]);
    }

    #[test]
    fn a_click_on_a_pin_opens_its_note() {
        let d = design(json!({}));
        let own = notes(&d.screens[0], 2);
        assert_eq!(near(own, "empty", 51., 20.), Some(0));
        assert_eq!(near(own, "filled", 51., 20.), None);
        assert_eq!(near(own, "empty", 53., 20.), None);
        let with = |text: &str| DesignNote {
            text: text.into(),
            ..own[0].clone()
        };
        assert_eq!(written(own, Some(0), with("Two")), [with("Two")]);
        assert_eq!(written(own, None, with("Two")), [own[0].clone(), with("Two")]);
        assert!(written(own, Some(0), with("")).is_empty());
        assert!(notes(&d.screens[0], 1).is_empty());
    }

    #[test]
    fn the_foot_says_what_comes_next() {
        let at = |step: &str, running| foot(&design(json!({ "step": step })), running);
        assert_eq!(
            at("design", false),
            "1 of 2 screens approved. The spec starts when all are."
        );
        assert_eq!(
            at("spec", true),
            "All 2 screens are approved. The spec is being written."
        );
        assert_eq!(
            at("spec", false),
            "All 2 screens are approved. Build all starts the build."
        );
        let small = counted(&design(json!({})).screens);
        assert_eq!(small, "3 screens: 1 new, 1 new layout, 1 small change");
    }

    #[test]
    fn an_approval_and_a_command_go_to_the_server_as_typed() {
        assert_eq!(
            ["iterate", "", "Approve Work", "approve", "/compact", "Ä bigger list"].map(asks_for_version),
            [true, true, false, false, false, true]
        );
    }

    #[test]
    fn a_version_has_its_card_under_the_row_before_it() {
        let d = design(json!({}));
        let at = |rows: &[i64], whole| -> Vec<(usize, String, &str, bool)> {
            let all = cards(&d, &None, rows, whole).into_iter();
            all.map(|(ix, c)| (ix, c.title, c.right, c.shown)).collect()
        };
        assert_eq!(
            at(&[50, 150, 250], true),
            [
                (0, "Work · Version 1".to_owned(), "first idea", false),
                (1, "Work on the phone · Version 1".to_owned(), "approved", false),
                (2, "Work · Version 2".to_owned(), "", true),
            ]
        );
        assert_eq!(at(&[250], true).len(), 3);
        // The rows of the older versions are not loaded.
        assert_eq!(at(&[250], false).len(), 1);
        assert!(at(&[], true).is_empty());
    }

    #[test]
    fn the_line_says_what_waits() {
        let run = |state: &str, why: &str| BuildRun {
            state: state.into(),
            why: why.into(),
            ..BuildRun::default()
        };
        let d = design(json!({}));
        assert_eq!(
            line(&d, &run("paused", "Look at the design")),
            (true, "Work page · Look at the design".into())
        );
        let on = line(&design(drawing()), &run("running", ""));
        assert_eq!(on, (false, "Work page · Drawing version 3".into()));
        // A question whose answer failed leaves no drawing to try again.
        let stuck = |why: &str| is_stuck(&d, &run("paused", why));
        assert_eq!(["The last turn failed", "Look at the design"].map(stuck), [true, false]);
    }
}
