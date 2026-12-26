// What was in the way a moment ago and is over, so Home says once that it is back.
use super::Home;
use crate::time::now_ms;
use gpui_kit::Context;

// How long it is said.
const BACK_FOR: i64 = 10 * 60_000;
pub const CALENDAR: &str = "scan:calendar:";

#[derive(Default)]
pub struct Trouble {
    offline: bool,
    // The number of accounts that were full.
    full: Option<usize>,
    calendar: bool,
    back: Option<(String, i64)>,
}

impl Trouble {
    pub fn back(&self, now: i64) -> Option<&str> {
        let fresh = self.back.as_ref().filter(|b| now - b.1 < BACK_FOR);
        fresh.map(|b| b.0.as_str())
    }

    fn see(&mut self, (offline, full, calendar): (bool, Option<usize>, bool), mac: &str, now: i64) {
        // Without a connection the rest is not known.
        if offline {
            self.offline = true;
            return;
        }
        let said = if self.calendar && !calendar {
            Some("The calendar is back. Nothing was missed.".into())
        } else if self.full.is_some() && full.is_none() {
            let who = if self.full == Some(1) {
                "Your account is free again."
            } else {
                "The accounts are free again."
            };
            Some(format!("{who} What waited runs now."))
        } else {
            self.offline.then(|| format!("{mac} is back."))
        };
        if let Some(said) = said {
            self.back = Some((said, now));
        }
        (self.offline, self.full, self.calendar) = (false, full, calendar);
    }
}

impl Home {
    pub(super) fn mac(&self) -> &str {
        if self.kept.mac.is_empty() {
            "Mordin"
        } else {
            &self.kept.mac
        }
    }

    // Follows what is in the way, and learns the name of Mordin's Mac once it answers.
    pub(super) fn look(&mut self, cx: &mut Context<Self>) {
        let (hub, now) = (self.hub.read(cx), now_ms());
        if hub.synced_at.is_none() && hub.unsynced.is_none() {
            return;
        }
        let setup = self.setup.read(cx);
        let calendar = if setup.known {
            setup.rows().iter().any(|r| r.id.starts_with(CALENDAR))
        } else {
            self.trouble.calendar
        };
        let seen = (hub.unsynced.is_some(), hub.full(now).map(|f| f.accounts), calendar);
        let mac = self.mac().to_owned();
        self.trouble.see(seen, &mac, now);
        if self.named || seen.0 {
            return;
        }
        self.named = true;
        let api = self.hub.read(cx).api();
        cx.spawn(async move |this, cx| {
            let got = cx.background_executor().spawn(async move { api.mac_name() }).await;
            let _ = this.update(cx, |h, _| match got {
                Ok(name) if name != h.kept.mac => {
                    h.kept.mac = name;
                    h.kept.save(now_ms());
                }
                Ok(_) => {}
                // Asked again after the next sync.
                Err(_) => h.named = false,
            });
        })
        .detach();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_says_once_that_something_is_back() {
        let mut t = Trouble::default();
        t.see((false, None, false), "Studio", 0);
        assert_eq!(t.back(0), None);
        t.see((false, Some(2), true), "Studio", 1);
        t.see((true, None, false), "Studio", 2);
        // Offline nothing is known, so nothing is back.
        assert_eq!(t.back(2), None);
        t.see((false, Some(2), true), "Studio", 3);
        assert_eq!(t.back(3), Some("Studio is back."));
        t.see((false, Some(2), false), "Studio", 4);
        assert_eq!(t.back(4), Some("The calendar is back. Nothing was missed."));
        t.see((false, None, false), "Studio", 5);
        assert_eq!(t.back(5), Some("The accounts are free again. What waited runs now."));
        assert_eq!(t.back(5 + BACK_FOR), None);
    }
}
