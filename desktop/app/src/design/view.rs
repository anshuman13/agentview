// The Design page's view: the nav on the left, the open page on the right.
use gpui_kit::component::text::TextView;
use gpui_kit::prelude::*;
use gpui_kit::*;

use super::guides::{Example, GUIDES, Part, example_label, parse_guide};
use super::swatches::{TOKEN_GROUPS, colours, hex, sizes};
use super::{COMPONENTS, Design, nav};
use crate::finance::view::section;
use crate::ops::row;
use crate::theme::tokens::{self, Colors};
use crate::theme::{Theme, tokens::dark, tokens::light};

fn title(name: &str, summary: &str, c: &Colors) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .px(tokens::SPACE_8)
        .pb(tokens::SPACE_16)
        .child(
            div()
                .text_size(tokens::TEXT_TITLE)
                .text_color(c.fg_strong)
                .child(name.to_string()),
        )
        .child(div().text_color(c.fg_muted).child(summary.to_string()))
}

fn shown(ex: &Example, c: &Colors) -> Div {
    match ex {
        Example::Text(t) => div().text_color(c.fg).child(t.clone()),
        Example::Id(id) => div().text_color(c.fg_muted).child(example_label(id)),
    }
}

fn do_dont(good: &Example, bad: &Example, c: &Colors) -> Div {
    let side = |label: &str, color: Hsla, ex: &Example| {
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .gap(tokens::SPACE_4)
            .p(tokens::SPACE_8)
            .rounded(tokens::R_DIALOG)
            .border_1()
            .border_color(c.border)
            .child(
                div()
                    .text_size(tokens::TEXT_META)
                    .text_color(color)
                    .child(label.to_string()),
            )
            .child(shown(ex, c))
    };
    div()
        .flex()
        .gap(tokens::SPACE_8)
        .px(tokens::SPACE_8)
        .py(tokens::SPACE_8)
        .child(side("Do", c.ok, good))
        .child(side("Don't", c.err, bad))
}

fn swatch(name: &str, color: Hsla, c: &Colors) -> Div {
    div()
        .flex()
        .items_center()
        .gap(tokens::SPACE_8)
        .h(tokens::H_NAV)
        .child(
            div()
                .flex_none()
                .size(px(18.))
                .rounded(tokens::R_CONTROL)
                .border_1()
                .border_color(c.border)
                .bg(color),
        )
        .child(div().flex_1().text_color(c.fg).child(name.to_string()))
        .child(
            div()
                .font_family(tokens::FONT_CODE)
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(hex(color)),
        )
}

impl Design {
    fn overview(&self, cx: &mut Context<Self>) -> Div {
        let c = Theme::of(cx).c;
        let mut d = div().child(title(
            "Design system",
            "Guidelines, tokens and components of AgentView",
            &c,
        ));
        for (label, pages) in nav() {
            d = d.child(section(label, None, &c));
            for p in pages {
                let slug = p.slug;
                d = d.child(
                    row(
                        SharedString::from(format!("ds-ov-{slug}")),
                        p.name.into(),
                        p.summary.into(),
                        vec![],
                        &c,
                    )
                    .cursor_pointer()
                    .hover(|r| r.bg(c.list_hover))
                    .on_click(cx.listener(move |s, _, _, cx| s.open(slug, cx))),
                );
            }
        }
        d
    }

    fn tokens_page(&self, slug: &str, name: &str, summary: &str, c: &Colors) -> Div {
        let head = title(name, summary, c);
        if slug == "colour" {
            let column = |label: &str, theme: Colors| {
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .p(tokens::SPACE_8)
                    .rounded(tokens::R_DIALOG)
                    .bg(theme.surf_bg)
                    .border_1()
                    .border_color(c.border)
                    .child(section(label, None, &theme))
                    .children(colours(&theme).into_iter().map(|(n, col)| swatch(n, col, &theme)))
            };
            return head.child(
                div()
                    .flex()
                    .gap(tokens::SPACE_8)
                    .px(tokens::SPACE_8)
                    .child(column("Dark", dark()))
                    .child(column("Light", light())),
            );
        }
        head.children(sizes(slug).into_iter().map(|(n, v)| {
            let sample = match slug {
                "type" => div().text_size(v).text_color(c.fg_strong).child("Aa Today"),
                "radius" => div()
                    .size(px(28.))
                    .rounded(v)
                    .border_1()
                    .border_color(c.border_strong)
                    .bg(c.surf_panel),
                _ => div().h(px(10.)).w(v).bg(c.accent),
            };
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_12)
                .min_h(tokens::H_NAV)
                .px(tokens::SPACE_8)
                .child(div().w(px(140.)).flex_none().text_color(c.fg).child(n.to_string()))
                .child(
                    div()
                        .w(px(48.))
                        .flex_none()
                        .font_family(tokens::FONT_CODE)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(format!("{}", f32::from(v))),
                )
                .child(div().flex_1().min_w_0().child(sample))
        }))
    }

    fn body(&self, cx: &mut Context<Self>) -> AnyElement {
        let c = Theme::of(cx).c;
        if let Some(g) = GUIDES.iter().find(|g| g.slug == self.slug) {
            let parts = parse_guide(g.source).into_iter().enumerate().map(|(i, p)| match p {
                Part::Md(text) => div()
                    .px(tokens::SPACE_8)
                    .child(TextView::markdown(
                        ElementId::Name(format!("ds-guide-{}-{i}", g.slug).into()),
                        text,
                    ))
                    .into_any_element(),
                Part::Pair { good, bad } => do_dont(&good, &bad, &c).into_any_element(),
            });
            return title(g.name, g.summary, &c).children(parts).into_any_element();
        }
        if let Some(t) = TOKEN_GROUPS.iter().find(|t| t.slug == self.slug) {
            return self.tokens_page(t.slug, t.name, t.summary, &c).into_any_element();
        }
        if let Some(k) = COMPONENTS.iter().find(|k| k.slug == self.slug) {
            return title(k.name, k.summary, &c)
                .child(section("Example", None, &c))
                .child(
                    div()
                        .mx(tokens::SPACE_8)
                        .py(tokens::SPACE_12)
                        .rounded(tokens::R_DIALOG)
                        .border_1()
                        .border_color(c.border)
                        .child(self.demo(k.slug, cx)),
                )
                .child(section("Source", None, &c))
                .child(
                    div()
                        .px(tokens::SPACE_8)
                        .font_family(tokens::FONT_CODE)
                        .text_size(tokens::TEXT_SMALL)
                        .text_color(c.fg_muted)
                        .child(k.source),
                )
                .into_any_element();
        }
        self.overview(cx).into_any_element()
    }
}

impl Render for Design {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = Theme::of(cx).c;
        let link = |id: String, label: &'static str, on: bool, slug: &'static str, cx: &mut Context<Self>| {
            div()
                .id(SharedString::from(id))
                .flex()
                .items_center()
                .h(tokens::H_TREE)
                .px(tokens::SPACE_8)
                .rounded(tokens::R_CONTROL)
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .cursor_pointer()
                .text_color(if on { c.fg_strong } else { c.fg })
                .when(on, |d| d.bg(c.list_selected))
                .hover(|d| d.bg(c.list_hover))
                .child(label)
                .on_click(cx.listener(move |s, _, _, cx| s.open(slug, cx)))
        };
        let mut list = div()
            .id("ds-nav")
            .flex()
            .flex_col()
            .flex_none()
            .w(px(200.))
            .h_full()
            .overflow_y_scroll()
            .py(tokens::SPACE_16)
            .px(tokens::SPACE_8)
            .border_r_1()
            .border_color(c.border)
            .child(link("ds-nav-home".into(), "Overview", self.slug.is_empty(), "", cx));
        for (label, pages) in nav() {
            list = list.child(section(label, None, &c));
            for p in pages {
                list = list.child(link(
                    format!("ds-nav-{}", p.slug),
                    p.name,
                    p.slug == self.slug,
                    p.slug,
                    cx,
                ));
            }
        }
        let main = div()
            .id("ds-main")
            .flex_1()
            .min_w_0()
            .h_full()
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .child(
                div().flex().justify_center().child(
                    div()
                        .w_full()
                        .max_w(px(760.))
                        .pt(tokens::SPACE_16)
                        .pb(tokens::SPACE_24)
                        .child(self.body(cx)),
                ),
            );
        div()
            .id("design-page")
            .track_focus(&self.focus)
            .flex()
            .size_full()
            .child(list)
            .child(main)
    }
}
