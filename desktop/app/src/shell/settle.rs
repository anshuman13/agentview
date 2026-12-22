// When a test copy's window is at rest: connected, no request on its way, nothing that moves. The bridge looks again
// after each short tick and `Settle` decides.
use std::collections::BTreeSet;

pub const TICK_MS: u64 = 16;
const LIMIT_MS: u64 = 5000;
// Text still for so many looks counts as at rest: longer than `wake::BATCH`, which holds new content back.
const LOOKS: u32 = 8;
// An animation without end, such as a spinner, moves no text: after this long only it is left.
const ANIMATED_MS: u64 = 600;

#[derive(Debug, Clone, Copy)]
pub struct Seen {
    pub linked: bool,
    pub requests: usize,
    // Whether a view asked for another frame.
    pub frame: bool,
    // `words::layout`.
    pub layout: u64,
}

#[derive(Default)]
pub struct Settle {
    layout: Option<u64>,
    since: u64,
    still: u32,
    calm: u32,
    waited: BTreeSet<&'static str>,
}

impl Settle {
    // Ok when the window is at rest, Err when it is not after the limit; both say what was waited for.
    pub fn look(&mut self, ms: u64, seen: Seen) -> Option<Result<String, String>> {
        let moved = self.layout.replace(seen.layout).is_some_and(|l| l != seen.layout);
        let open: Vec<&str> = [
            (!seen.linked, "the server"),
            (seen.requests > 0, "requests"),
            (moved, "text that moved"),
        ]
        .into_iter()
        .filter_map(|(on, what)| on.then_some(what))
        .collect();
        self.waited.extend(open.iter());
        if open.is_empty() {
            self.still += 1;
        } else {
            (self.still, self.since) = (0, ms);
        }
        self.calm = if seen.frame { 0 } else { self.calm + 1 };
        let animated = self.calm < LOOKS;
        if self.still >= LOOKS && (!animated || ms - self.since >= ANIMATED_MS) {
            let mut said = format!("settled in {ms} ms");
            if !self.waited.is_empty() {
                let waited: Vec<&str> = self.waited.iter().copied().collect();
                said += &format!(", waited for {}", waited.join(", "));
            }
            if animated {
                said += ", an animation goes on";
            }
            return Some(Ok(said));
        }
        (ms >= LIMIT_MS).then(|| {
            let open = if open.is_empty() {
                "an animation".to_owned()
            } else {
                open.join(", ")
            };
            Err(format!("not settled in {ms} ms, still waits for {open}"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{Seen, Settle, TICK_MS};

    const REST: Seen = Seen {
        linked: true,
        requests: 0,
        frame: false,
        layout: 1,
    };

    // Looks once per tick at what `at` shows, until it is settled or gives up.
    fn run(at: impl Fn(u64) -> Seen) -> Result<String, String> {
        let mut settle = Settle::default();
        (0..)
            .map(|n| n * TICK_MS)
            .find_map(|ms| settle.look(ms, at(ms)))
            .unwrap()
    }

    #[test]
    fn a_window_at_rest_settles_after_a_few_looks() {
        assert_eq!(run(|_| REST), Ok("settled in 112 ms".into()));
    }

    #[test]
    fn it_waits_for_requests_and_then_for_what_they_draw() {
        let said = run(|ms| Seen {
            requests: usize::from(ms < 200),
            layout: if ms < 240 { 1 } else { 2 },
            ..REST
        });
        assert_eq!(
            said,
            Ok("settled in 368 ms, waited for requests, text that moved".into())
        );
    }

    #[test]
    fn a_spinner_does_not_hold_it_but_moving_text_does() {
        assert_eq!(
            run(|_| Seen { frame: true, ..REST }),
            Ok("settled in 608 ms, an animation goes on".into())
        );
        assert_eq!(
            run(|ms| Seen { layout: ms, ..REST }),
            Err("not settled in 5008 ms, still waits for text that moved".into())
        );
    }

    #[test]
    fn it_gives_up_on_a_server_that_is_gone() {
        assert_eq!(
            run(|_| Seen { linked: false, ..REST }),
            Err("not settled in 5008 ms, still waits for the server".into())
        );
    }
}
