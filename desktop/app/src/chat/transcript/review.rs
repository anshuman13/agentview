// The change review card as web's `ChangeReview`: each file's hunks as removed and added lines with Keep and Undo,
// a file's Keep file and Undo file, Keep all, and Kept or Undone once decided.
use gpui_kit::component::Sizable;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::chat::Transcript;
use crate::protocol::{ClientMessage, ReviewFile, ReviewHunk};
use crate::theme::{Colors, tokens};

fn state(s: &str) -> &'static str {
    if s == "undone" { "Undone" } else { "Kept" }
}

fn changes(n: usize) -> String {
    format!("{n} change{}", if n == 1 { "" } else { "s" })
}

fn button(
    this: &Entity<Transcript>,
    key: String,
    label: &'static str,
    primary: bool,
    msg: ClientMessage,
) -> impl IntoElement {
    let entity = this.clone();
    Button::new(ElementId::Name(key.into()))
        .label(label)
        .xsmall()
        .when(primary, |b| b.primary())
        .when(!primary, |b| b.ghost())
        .on_click(move |_, _, cx| {
            let msg = msg.clone();
            entity.update(cx, |t, cx| t.send(msg, cx));
        })
}

fn review(id: &str, action: &'static str, file: Option<&str>, hunk: Option<usize>) -> ClientMessage {
    ClientMessage::Review {
        id: id.to_owned(),
        action,
        file: file.map(str::to_owned),
        hunk,
    }
}

fn hunk(this: &Entity<Transcript>, id: &str, file: &str, k: usize, h: &ReviewHunk, c: &Colors) -> AnyElement {
    let line = |sign: &str, text: &str, bg: Hsla| {
        div()
            .px(tokens::SPACE_8)
            .bg(bg)
            .whitespace_nowrap()
            .overflow_hidden()
            .child(format!("{sign} {text}"))
    };
    let key = format!("{id}-{file}-{k}");
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_4)
        .child(
            div()
                .rounded(tokens::R_CONTROL)
                .border_1()
                .border_color(c.border_card)
                .overflow_hidden()
                .bg(c.surf_bg)
                .font_family(tokens::FONT_CODE)
                .text_size(tokens::TEXT_SMALL)
                .child(
                    div()
                        .px(tokens::SPACE_8)
                        .text_color(c.fg_muted)
                        .child(format!("Line {}", h.line)),
                )
                .children(h.del.iter().map(|l| line("-", l, c.err.opacity(0.16))))
                .children(h.add.iter().map(|l| line("+", l, c.ok.opacity(0.16)))),
        )
        .child(match &h.state {
            Some(s) => div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(state(s))
                .into_any_element(),
            None => div()
                .flex()
                .gap(tokens::SPACE_4)
                .child(button(
                    this,
                    format!("keep-{key}"),
                    "Keep",
                    false,
                    review(id, "keep", Some(file), Some(k)),
                ))
                .child(button(
                    this,
                    format!("undo-{key}"),
                    "Undo",
                    false,
                    review(id, "undo", Some(file), Some(k)),
                ))
                .into_any_element(),
        })
        .into_any_element()
}

fn file(this: &Entity<Transcript>, id: &str, f: &ReviewFile, c: &Colors) -> AnyElement {
    let label = if f.created {
        Some("New file")
    } else if f.large {
        Some("Too large to show, see Changes")
    } else if f.binary {
        Some("Binary file")
    } else {
        None
    };
    let undecided = if f.hunks.is_empty() {
        f.state.is_none()
    } else {
        f.hunks.iter().any(|h| h.state.is_none())
    };
    let key = format!("{id}-{}", f.path);
    div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_8)
        .child(
            div()
                .flex()
                .items_center()
                .gap(tokens::SPACE_8)
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .font_family(tokens::FONT_CODE)
                        .text_size(tokens::TEXT_SMALL)
                        .child(f.path.clone()),
                )
                .children(label.map(|l| div().text_size(tokens::TEXT_SMALL).text_color(c.fg_muted).child(l)))
                .when(undecided, |d| {
                    d.child(button(
                        this,
                        format!("keepf-{key}"),
                        "Keep file",
                        false,
                        review(id, "keep", Some(&f.path), None),
                    ))
                    .when(!f.binary, |d| {
                        d.child(button(
                            this,
                            format!("undof-{key}"),
                            "Undo file",
                            false,
                            review(id, "undo", Some(&f.path), None),
                        ))
                    })
                })
                .when(!undecided, |d| {
                    d.children(f.state.as_deref().map(|s| {
                        div()
                            .text_size(tokens::TEXT_SMALL)
                            .text_color(c.fg_muted)
                            .child(state(s))
                    }))
                }),
        )
        .children(
            f.hunks
                .iter()
                .enumerate()
                .map(|(k, h)| hunk(this, id, &f.path, k, h, c)),
        )
        .into_any_element()
}

pub(super) fn card(
    this: &Entity<Transcript>,
    id: &str,
    files: &[ReviewFile],
    result: Option<&str>,
    c: &Colors,
) -> AnyElement {
    let count = files.iter().map(|f| f.hunks.len().max(1)).sum::<usize>();
    let head = |title: String| div().text_color(c.fg_strong).child(title);
    let card = div()
        .flex()
        .flex_col()
        .gap(tokens::SPACE_8)
        .p(tokens::SPACE_12)
        .rounded(tokens::R_DIALOG)
        .bg(c.surf_panel)
        .border_1()
        .border_color(c.border_strong);
    match result {
        Some(r) => card.child(head(format!("Reviewed {}", changes(count)))).child(
            div()
                .text_size(tokens::TEXT_SMALL)
                .text_color(c.fg_muted)
                .child(r.to_owned()),
        ),
        None => card
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(tokens::SPACE_8)
                    .child(div().flex_1().child(head(format!("Review {}", changes(count)))))
                    .child(button(
                        this,
                        format!("keepall-{id}"),
                        "Keep all",
                        true,
                        review(id, "keep", None, None),
                    )),
            )
            .children(files.iter().map(|f| file(this, id, f, c))),
    }
    .into_any_element()
}
