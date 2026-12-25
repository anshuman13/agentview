// What a message changed, so a view redraws only for the parts it shows.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Changed {
    // The whole chat was read again, or an older page came in.
    pub all: bool,
    // Ids of events that are new or were replaced.
    pub events: Vec<String>,
    // Ids of replies that only grew.
    pub grown: Vec<String>,
    pub session: bool,
    pub live: bool,
    pub pending: bool,
    // The builds with a spec or a design.
    pub runs: bool,
    // The stream's link, a failed command, and the older page's state.
    pub link: bool,
}

impl Changed {
    pub fn all() -> Self {
        Self {
            all: true,
            ..Self::default()
        }
    }

    pub fn link() -> Self {
        Self {
            link: true,
            ..Self::default()
        }
    }

    pub fn event(id: &str) -> Self {
        Self {
            events: vec![id.to_owned()],
            ..Self::default()
        }
    }

    pub fn any(&self) -> bool {
        *self != Self::default()
    }

    // Which chat is open may have changed, or what the session says.
    pub fn chat(&self) -> bool {
        self.all || self.session
    }

    pub fn merge(&mut self, other: Self) {
        fn add(held: &mut Vec<String>, new: Vec<String>) {
            for id in new {
                if !held.contains(&id) {
                    held.push(id);
                }
            }
        }
        add(&mut self.events, other.events);
        add(&mut self.grown, other.grown);
        self.all |= other.all;
        self.session |= other.session;
        self.live |= other.live;
        self.pending |= other.pending;
        self.runs |= other.runs;
        self.link |= other.link;
    }
}
