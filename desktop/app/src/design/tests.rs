use super::rules::guide_link;

#[test]
fn links_between_guides_open_their_page() {
    assert_eq!(guide_link("layout.md"), Some("layout"));
    assert_eq!(guide_link("voice.md#errors"), Some("voice"));
    assert_eq!(guide_link("../design-system.md#type"), None);
    assert_eq!(guide_link("https://example.com"), None);
}
