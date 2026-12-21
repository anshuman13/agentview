// The chat a link names: a notification click or "Open AgentView" in the menu bar app opens the app with an
// AgentView URL, and a plain `?chat=<id>` from a trusted host opens that chat.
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

pub fn chat_target(link: &str) -> Option<String> {
    let url = Url::parse(link).ok()?;
    if !matches!(url.scheme(), "http" | "https") || !trusted(&url) {
        return None;
    }
    let (_, id) = url.query_pairs().find(|(k, _)| k == "chat")?;
    let ok = !id.is_empty() && id.len() <= 100 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| id.into_owned())
}

#[cfg(test)]
mod tests {
    use super::chat_target;

    #[test]
    fn takes_only_a_plain_id_from_agentview() {
        assert_eq!(
            chat_target("http://localhost:7777/?chat=abc-1_2"),
            Some("abc-1_2".into())
        );
        assert_eq!(chat_target("http://127.0.0.1:7777/?x=1&chat=abc"), Some("abc".into()));
        assert_eq!(chat_target("http://100.80.1.2:7777/?chat=abc"), Some("abc".into()));
        assert_eq!(chat_target("http://localhost:7777/"), None);
        assert_eq!(chat_target("http://localhost:7777/?chat="), None);
        assert_eq!(chat_target("http://localhost:7777/?chat=a%27);alert(1)//"), None);
        assert_eq!(chat_target("https://example.com/?chat=abc"), None);
        assert_eq!(chat_target("file:///tmp/?chat=abc"), None);
    }
}
