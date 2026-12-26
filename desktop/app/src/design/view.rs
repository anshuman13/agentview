// The Design page's view: the nav on the left, the open page on the right.
use gpui_kit::component::input::Input;
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::components::Component;
use super::examples::drawing;
use super::guides::{Example, GUIDES, Guide, Part, parse_guide};
use super::rules::guide_link;
use super::swatches::{TOKEN_GROUPS, TokenGroup, colours, sizes};
use super::{COMPONENTS, Design, HELPERS, NAV, PAGE};
use crate::settings::prefs::Prefs;
use crate::theme::{Colors, Theme, hex, kit, tokens};

const NAV_W: Pixels = px(220.);
// The samples' column on a size page.
const LEAD_W: Pixels = px(150.);
// Room for the nav and a page of its full width beside it.
const BOTH_MIN: Pixels = px(900.);

// A page: its title, which stays, over what scrolls.
type Shown = (Div, Div);

fn shown(ex: &Example, c: &Colors) -> Div {
    match ex {
        Example::Text(t) => div().text_color(c.fg).child(t.clone()),
        Example::Id(id) => drawing(id, c).unwrap_or_else(div),
    }
}

// Side by side, or stacked where a drawing would be cut.
fn do_dont(good: &Example, bad: &Example, c: &Colors) -> Div {
    let side = |label: &str, icon: &str, color: Hsla, ex: &Example| {
        kit::card(c)
            .flex_1()
            .min_w(px(240.))
            .gap(tokens::SPACE_4)
            .p(kit::ROW_PAD)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_4)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(color)
                    .child(kit::icon(icon, tokens::ICON_SMALL, color))
                    .child(label.to_string()),
            )
            .child(shown(ex, c))
    };
    div()
        .flex()
        .flex_wrap()
        .gap(tokens::SPACE_12)
        .child(side("Do", "check", c.ok, good))
        .child(side("Don't", "close", c.err, bad))
}

fn code(text: impl Into<SharedString>, color: Hsla) -> Div {
    div()
        .flex_none()
        .font_family(tokens::FONT_CODE)
        .text_size(tokens::TEXT_SMALL)
        .text_color(color)
        .child(text.into())
}

impl Design {
    pub(super) fn narrow(&self) -> bool {
        self.room < BOTH_MIN
    }

    // A row that copies `name` and says so in place of its value.
    fn copy_row(
        &self,
        id: String,
        name: &'static str,
        value: Option<String>,
        lead: Option<Div>,
        c: &Colors,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let end = if self.copied == Some(name) {
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(tokens::SPACE_4)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.accent)
                .child(kit::icon("check", tokens::ICON_SMALL, c.accent))
                .child("Copied")
        } else {
            code(value.unwrap_or_default(), c.fg_muted)
        };
        kit::row(SharedString::from(id), c)
            .children(lead)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .overflow_hidden()
                    .text_ellipsis()
                    .whitespace_nowrap()
                    .font_family(tokens::FONT_CODE)
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_strong)
                    .child(name),
            )
            .child(end)
            .on_click(cx.listener(move |d, _, _, cx| d.copy(name, cx)))
    }

    fn colour_card(&self, label: &'static str, theme: Colors, cx: &mut Context<Self>) -> Div {
        let colours = colours(&theme);
        let rows = colours
            .into_iter()
            .map(|(name, color)| {
                let swatch = div()
                    .flex_none()
                    .size(tokens::MARK)
                    .rounded(tokens::R_CONTROL)
                    .border_1()
                    .border_color(theme.border_strong)
                    .bg(color);
                let id = format!("ds-colour-{label}-{name}");
                self.copy_row(id, name, Some(hex(color)), Some(swatch), &theme, cx)
                    .min_h(tokens::H_LIST)
                    .into_any_element()
            })
            .collect();
        kit::group(
            kit::section(label, &Theme::of(cx).c),
            kit::list(rows, kit::LEAD_INSET, &theme),
        )
        .flex_1()
        .min_w(px(260.))
    }

    fn tokens_page(&self, t: &TokenGroup, cx: &mut Context<Self>) -> Shown {
        let c = Theme::of(cx).c;
        let head = kit::title_bar(t.name, Some(t.summary.into()), &c);
        let page = kit::body();
        let hint = "Click a token to copy its name";
        if t.slug == "colour" {
            let page = page.child(div().text_color(c.fg_muted).child(hint)).child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(tokens::SPACE_16)
                    .child(self.colour_card("Dark", Prefs::of(cx).theme().palettes().dark, cx))
                    .child(self.colour_card("Light", Prefs::of(cx).theme().palettes().light, cx)),
            );
            return (head, page);
        }
        let rows = sizes(t.slug)
            .into_iter()
            .map(|(name, v)| {
                let sample = match t.slug {
                    "type" => div().text_size(v).text_color(c.fg_strong).child("Aa Today"),
                    "radius" => div()
                        .size(tokens::H_LIST)
                        .rounded(v)
                        .border_1()
                        .border_color(c.border_strong)
                        .bg(c.surf_panel),
                    // The sidebar widths do not fit the column.
                    _ if v > LEAD_W => div(),
                    _ => div().h(tokens::SPACE_8).w(v).rounded(tokens::R_ROW).bg(c.accent),
                };
                let lead = div().w(LEAD_W).flex_none().overflow_hidden().child(sample);
                self.copy_row(
                    format!("ds-size-{name}"),
                    name,
                    Some(format!("{}px", f32::from(v))),
                    Some(lead),
                    &c,
                    cx,
                )
                .into_any_element()
            })
            .collect();
        let page = page.child(kit::group(kit::section(hint, &c), kit::list(rows, kit::ROW_PAD, &c)));
        (head, page)
    }

    fn guide_page(&self, g: &'static Guide, cx: &mut Context<Self>) -> Shown {
        let c = Theme::of(cx).c;
        let me = cx.entity().downgrade();
        let parts = parse_guide(g.source).into_iter().enumerate().map(|(i, p)| match p {
            Part::Md(text) => {
                let me = me.clone();
                TextView::markdown(ElementId::Name(format!("ds-guide-{}-{i}", g.slug).into()), text)
                    // The other docs are not in the window, so only links between guides stay links.
                    .link(|l, _| guide_link(&l.url).map(|_| l.clone()))
                    .on_link_click(move |url, _, window, cx| {
                        if let Some(slug) = guide_link(url) {
                            // After the click, since the text takes the keys at the end of it and goes with its page.
                            let me = me.clone();
                            window.defer(cx, move |window, cx| {
                                let _ = me.update(cx, |d, cx| {
                                    d.focus.focus(window, cx);
                                    d.open(slug, cx);
                                });
                            });
                        }
                    })
                    .into_any_element()
            }
            Part::Pair { good, bad } => do_dont(&good, &bad, &c).into_any_element(),
        });
        let body = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_16)
            .line_height(relative(1.5))
            .children(parts);
        let head = kit::title_bar(g.name, Some(g.summary.into()), &c);
        (head, kit::body().child(body))
    }

    fn component_page(&self, k: &Component, cx: &mut Context<Self>) -> Shown {
        let c = Theme::of(cx).c;
        let demo = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child((k.demo)(self, cx))
            .children(self.pressed.map(|p| {
                div()
                    .text_size(tokens::TEXT_SMALL)
                    .text_color(c.fg_muted)
                    .child(format!("Clicked {p}"))
            }));
        let names = k
            .pieces
            .iter()
            .map(|name| {
                self.copy_row(format!("ds-piece-{name}"), name, None, None, &c, cx)
                    .into_any_element()
            })
            .collect();
        let head = kit::title_bar(k.name, Some(k.summary.into()), &c);
        let page = kit::body()
            .child(kit::group(kit::section("Example", &c), demo))
            .child(kit::group(
                kit::section("Click a name to copy it", &c),
                kit::list(names, kit::ROW_PAD, &c),
            ));
        (head, page)
    }

    // Every page as cards of rows; in a narrow window it is also the nav, with the search and the cursor.
    fn overview(&self, window: &Window, cx: &mut Context<Self>) -> Shown {
        let c = Theme::of(cx).c;
        let groups = if self.narrow() { self.shown(cx) } else { super::nav() };
        let none = groups.is_empty();
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_12)
            .child(kit::title_bar(
                "Design system",
                Some("Guidelines, tokens and components of Mekk".into()),
                &c,
            ))
            .when(self.narrow(), |d| d.child(self.search_el(window, cx)));
        let mut page = kit::body();
        for (label, pages) in groups {
            let rows = pages
                .into_iter()
                .map(|p| {
                    let slug = p.slug;
                    let at = self.narrow() && self.cursor == Some(slug);
                    let row = kit::row(SharedString::from(format!("ds-ov-{slug}")), &c)
                        .child(kit::lines(p.name, Some(p.summary.into()), &c))
                        .child(kit::icon("chevron-right", tokens::ICON, c.fg_muted))
                        .when(at, |d| d.bg(c.list_selected))
                        .on_click(cx.listener(move |d, _, _, cx| d.open(slug, cx)));
                    if at { self.reveal.mark(row) } else { row }.into_any_element()
                })
                .collect();
            page = page.child(kit::group(kit::section(label, &c), kit::list(rows, kit::ROW_PAD, &c)));
        }
        (head, page.when(none, |d| d.child(kit::empty("No pages match", &c))))
    }

    fn page(&self, window: &Window, cx: &mut Context<Self>) -> Shown {
        if let Some(g) = GUIDES.iter().find(|g| g.slug == self.slug) {
            return self.guide_page(g, cx);
        }
        if let Some(t) = TOKEN_GROUPS.iter().find(|t| t.slug == self.slug) {
            return self.tokens_page(t, cx);
        }
        if let Some(k) = COMPONENTS.iter().chain(&HELPERS).find(|k| k.slug == self.slug) {
            return self.component_page(k, cx);
        }
        self.overview(window, cx)
    }

    fn search_el(&self, window: &Window, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let focused = self.search.read(cx).focus_handle(cx).is_focused(window);
        kit::field(&c)
            .flex_none()
            .when(focused, |d| d.border_color(c.focus))
            .child(kit::icon("search", tokens::ICON, c.fg_muted))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(Input::new(&self.search).appearance(false)),
            )
            .when(!self.query(cx).is_empty(), |d| {
                d.pr(tokens::SPACE_4).child(
                    kit::icon_button("ds-search-clear", "Close", "close", &c)
                        .on_click(cx.listener(|d, _, window, cx| d.back(window, cx))),
                )
            })
    }

    fn nav_row(&self, slug: &'static str, name: &'static str, cx: &mut Context<Self>) -> Stateful<Div> {
        let c = Theme::of(cx).c;
        let on = slug == self.slug;
        let at = self.cursor == Some(slug);
        let row = div()
            .id(SharedString::from(format!("ds-nav-{slug}")))
            .flex()
            .flex_none()
            .items_center()
            .h(tokens::H_NAV)
            .px(tokens::SPACE_8)
            .rounded(tokens::R_MENU)
            .border_1()
            .border_color(if at { c.focus } else { gpui_kit::transparent_black() })
            .overflow_hidden()
            .whitespace_nowrap()
            .cursor_pointer()
            .text_color(if on { c.fg_strong } else { c.fg })
            .when(on, |d| d.bg(c.list_selected).font_weight(FontWeight::MEDIUM))
            .when(!on, |d| d.hover(|d| d.bg(c.list_hover)))
            .child(name)
            .on_click(cx.listener(move |d, _, _, cx| d.open(slug, cx)));
        if at { self.reveal.mark(row) } else { row }
    }

    fn nav_el(&self, window: &Window, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let groups = self.shown(cx);
        let mut rows = div()
            .id("ds-nav-rows")
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .restrict_scroll_to_axis()
            .track_scroll(&self.reveal.scroll)
            .px(tokens::SPACE_12)
            .pb(tokens::SPACE_16)
            .when(self.query(cx).is_empty(), |d| d.child(self.nav_row("", "Overview", cx)))
            .when(groups.is_empty(), |d| {
                d.child(div().px(tokens::SPACE_8).text_color(c.fg_muted).child("No pages match"))
            });
        for (label, pages) in groups {
            rows = rows.child(
                kit::section(label, &c)
                    .flex_none()
                    .px(tokens::SPACE_8)
                    .mt(tokens::SPACE_12),
            );
            for p in pages {
                rows = rows.child(self.nav_row(p.slug, p.name, cx));
            }
        }
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(NAV_W)
            .h_full()
            .border_r_1()
            .border_color(c.border)
            .child(div().p(tokens::SPACE_12).child(self.search_el(window, cx)))
            .child(rows)
    }

    // The element the keys act in: the nav, or in a narrow window whatever is shown.
    fn keyed(&self, el: Div, context: &'static str, cx: &mut Context<Self>) -> Stateful<Div> {
        el.id("ds-keys")
            .key_context(context)
            .track_focus(&self.focus)
            .on_action(cx.listener(|d, _: &super::NextPage, _, cx| d.go(true, cx)))
            .on_action(cx.listener(|d, _: &super::PrevPage, _, cx| d.go(false, cx)))
            .on_action(cx.listener(|d, _: &super::OpenPage, _, cx| d.open_cursor(cx)))
            .on_action(cx.listener(|d, _: &super::FocusSearch, window, cx| {
                d.search.update(cx, |i, cx| i.focus(window, cx));
            }))
            .on_action(cx.listener(|d, _: &super::Back, window, cx| d.back(window, cx)))
    }
}

impl Render for Design {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let (head, body) = self.page(window, cx);
        let root = div().id("design-page").flex().size_full();
        if !self.narrow() {
            let nav = self.nav_el(window, cx);
            return root.child(self.keyed(nav, NAV, cx)).child(
                div()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .child(kit::held(head, kit::page("ds-main", body).track_scroll(&self.scroll))),
            );
        }
        if self.slug.is_empty() {
            let page = kit::held(head, kit::page("ds-main", body).track_scroll(&self.reveal.scroll));
            return root.child(self.keyed(page, NAV, cx));
        }
        let back = kit::action("ds-all", "All pages", "arrow-left", &c)
            .ml(-tokens::SPACE_8)
            .on_click(cx.listener(|d, _, _, cx| d.open("", cx)));
        let head = div()
            .flex()
            .flex_col()
            .gap(tokens::SPACE_8)
            .child(div().flex().child(back))
            .child(head);
        let page = kit::held(head, kit::page("ds-main", body).track_scroll(&self.scroll));
        root.child(self.keyed(page, PAGE, cx))
    }
}
