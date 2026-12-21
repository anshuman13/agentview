// Android's EventStream rules: the SSE line parser and the reconnect backoff.

pub const BACKOFF_SECONDS: [u64; 5] = [1, 2, 4, 8, 15];
const JITTER: f64 = 0.2;

// The wait before reconnect attempt `attempt` (0-based), with 20% jitter; `random` is in [0, 1).
pub fn backoff_ms(attempt: usize, random: f64) -> u64 {
    let base = BACKOFF_SECONDS[attempt.min(BACKOFF_SECONDS.len() - 1)] * 1000;
    (base as f64 * (1.0 + (random * 2.0 - 1.0) * JITTER)) as u64
}

// Hands out the data of unnamed events; named events such as ping only mark the link as alive.
// An event's id is reported at its blank line, so a drop mid-event leaves the last applied id.
#[derive(Default)]
pub struct SseParser {
    data: String,
    has_data: bool,
    named: bool,
    id: Option<String>,
}

pub enum SseItem {
    Data(String),
    Id(String),
}

impl SseParser {
    pub fn line(&mut self, line: &str, out: &mut Vec<SseItem>) {
        if line.is_empty() {
            if self.has_data && !self.named {
                out.push(SseItem::Data(std::mem::take(&mut self.data)));
            }
            if let Some(id) = self.id.take() {
                out.push(SseItem::Id(id));
            }
            self.data.clear();
            self.has_data = false;
            self.named = false;
        } else if let Some(id) = line.strip_prefix("id:") {
            self.id = Some(id.trim().to_owned());
        } else if line.starts_with("event:") {
            self.named = true;
        } else if let Some(d) = line.strip_prefix("data:") {
            if self.has_data {
                self.data.push('\n');
            }
            self.data.push_str(d.strip_prefix(' ').unwrap_or(d));
            self.has_data = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(lines: &[&str]) -> Vec<String> {
        let mut p = SseParser::default();
        let mut out = Vec::new();
        for l in lines {
            p.line(l, &mut out);
        }
        out.into_iter()
            .map(|i| match i {
                SseItem::Data(d) => format!("data {d}"),
                SseItem::Id(id) => format!("id {id}"),
            })
            .collect()
    }

    #[test]
    fn backoff_steps_and_caps() {
        let mid: Vec<u64> = (0..7).map(|a| backoff_ms(a, 0.5)).collect();
        assert_eq!(mid, [1000, 2000, 4000, 8000, 15000, 15000, 15000]);
        assert_eq!(backoff_ms(0, 0.0), 800);
        assert_eq!(backoff_ms(4, 0.999_999), 17_999);
    }

    #[test]
    fn data_then_id_at_the_blank_line() {
        assert_eq!(feed(&["id: 7", "data: {\"a\":1}", ""]), ["data {\"a\":1}", "id 7"]);
    }

    #[test]
    fn joins_lines_and_skips_named_events() {
        assert_eq!(feed(&["data: a", "data:b", ""]), ["data a\nb"]);
        assert!(feed(&["event: ping", "data:", ""]).is_empty());
        assert!(feed(&["id: 3", "data: x"]).is_empty());
    }
}
