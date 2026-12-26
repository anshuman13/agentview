// What a link names: a notification click or "Open Mekk" in the menu bar app opens the app with a Mekk URL, where a
// plain `?chat=<id>` from a trusted host opens that chat and `?view=home` opens Home.
use std::net::Ipv4Addr;

use url::Url;

fn trusted(url: &Url) -> bool {
    match url.host_str() {
        Some(h) => {
            h == "localhost"
                || h == "127.0.0.1"
                || h.ends_with(".netbird.cloud")
                || h.parse::<Ipv4Addr>()
                    .is_ok_and(|ip| ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1]))
        }
        None => false,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    Chat(String),
    Home,
}

pub fn target(link: &str) -> Option<Target> {
    let url = Url::parse(link).ok()?;
    if !matches!(url.scheme(), "http" | "https") || !trusted(&url) {
        return None;
    }
    if url.query_pairs().any(|(k, v)| k == "view" && v == "home") {
        return Some(Target::Home);
    }
    let (_, id) = url.query_pairs().find(|(k, _)| k == "chat")?;
    let ok = !id.is_empty() && id.len() <= 100 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| Target::Chat(id.into_owned()))
}

#[cfg(test)]
mod tests {
    use super::{Target, target};

    #[test]
    fn takes_only_a_plain_id_from_agentview() {
        let chat = |id: &str| Some(Target::Chat(id.into()));
        assert_eq!(target("http://127.0.0.1:7777/?view=home"), Some(Target::Home));
        assert_eq!(target("https://example.com/?view=home"), None);
        assert_eq!(target("http://localhost:7777/?chat=abc-1_2"), chat("abc-1_2"));
        assert_eq!(target("http://127.0.0.1:7777/?x=1&chat=abc"), chat("abc"));
        assert_eq!(target("http://100.80.1.2:7777/?chat=abc"), chat("abc"));
        assert_eq!(target("http://localhost:7777/"), None);
        assert_eq!(target("http://localhost:7777/?chat="), None);
        assert_eq!(target("http://localhost:7777/?chat=a%27);alert(1)//"), None);
        assert_eq!(target("https://example.com/?chat=abc"), None);
        assert_eq!(target("file:///tmp/?chat=abc"), None);
    }
}
