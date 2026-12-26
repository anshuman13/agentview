// Which words of a failed load the user reads, and which stand behind Details.

// Words of a decoder, a status code or the system: they say nothing to the user.
const RAW: [&str; 11] = [
    "invalid type",
    "invalid value",
    "invalid length",
    "missing field",
    "unknown field",
    "unknown variant",
    "duplicate field",
    "expected ",
    " at line ",
    "os error",
    "HTTP ",
];

// The reasons for a failed load that are ours and say what is wrong. Any other is the server's own text.
const KNOWN: [&str; 3] = ["Not connected", "The server did not answer", "Mordin is not answering"];

// The line to show for "Could not load trips: <why>", and the reason alone when it is raw.
pub fn plain(text: &str) -> (String, Option<String>) {
    let loads = text.starts_with("Could not ");
    let raw = |s: &str| RAW.iter().any(|r| s.contains(r));
    if let Some((what, why)) = text.split_once(": ").filter(|(what, _)| loads && !raw(what)) {
        let known = KNOWN.iter().any(|k| why.starts_with(k)) && !raw(why);
        return if known {
            (text.to_owned(), None)
        } else {
            (what.to_owned(), Some(why.to_owned()))
        };
    }
    if !raw(text) {
        return (text.to_owned(), None);
    }
    let (line, why) = match text.split_once(": ") {
        Some((what, why)) if !what.is_empty() && !raw(what) => (what, why),
        _ => ("Could not load this", text),
    };
    (line.to_owned(), Some(why.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::plain;

    #[test]
    fn a_raw_reason_stands_behind_details() {
        let shown = |text: &str| {
            let (line, raw) = plain(text);
            (line, raw.is_some())
        };
        let gone = "Could not load trips: Not connected to the server";
        assert_eq!(shown(gone), (gone.into(), false));
        let raw = "Could not load trips: invalid type: null, expected a string at line 1 column 9";
        assert_eq!(shown(raw), ("Could not load trips".into(), true));
        // The line above it is not said twice.
        let why = "invalid type: null, expected a string at line 1 column 9";
        assert_eq!(plain(raw).1.as_deref(), Some(why));
        assert_eq!(
            shown("Could not load trips: no such table"),
            ("Could not load trips".into(), true)
        );
        // What to change stays in view when the user's own edit was refused.
        assert_eq!(
            shown("Not saved: the name is taken"),
            ("Not saved: the name is taken".into(), false)
        );
        assert_eq!(shown("missing field `id`"), ("Could not load this".into(), true));
        assert_eq!(
            shown("Could not load usage: Server returned HTTP 500"),
            ("Could not load usage".into(), true)
        );
    }
}
