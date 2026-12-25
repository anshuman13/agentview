// A picture of the page in the middle pane, for a chat that asks look_at_page for one. The window draws a frame that is
// not put on the screen: in it a password or key field lies under a cover, and the pane says where it is. The picture is
// cut from that frame, so the sidebar and the chat are not in it.
use std::cell::Cell;
use std::io::Cursor;

use gpui_kit::prelude::*;
use gpui_kit::*;
use image::imageops::{self, FilterType};
use image::{ImageFormat, RgbaImage};

use crate::theme::{Colors, tokens};

// The server takes no larger one.
const MAX_BYTES: usize = 2_000_000;
pub const COVERED: &str = "Covered";
pub const TOO_LARGE: &str = "it does not fit in 2 MB";
const NO_WEB: &str = "A web page inside it, such as a sketch, is missing in the picture.";

#[derive(Clone, Copy, Default)]
struct Seen {
    pane: Option<Bounds<Pixels>>,
    web: bool,
}

thread_local! {
    // What the frame of a picture has told so far, none while the window draws for the screen.
    static SEEN: Cell<Option<Seen>> = const { Cell::new(None) };
}

pub struct Taken {
    pub image: RgbaImage,
    pub note: Option<&'static str>,
}

pub fn taking() -> bool {
    SEEN.get().is_some()
}

fn see(change: impl FnOnce(&mut Seen)) {
    if let Some(mut seen) = SEEN.get() {
        change(&mut seen);
        SEEN.set(Some(seen));
    }
}

// A child of the middle pane, which has to be `relative`: tells where the pane is.
pub fn pane() -> Option<impl IntoElement> {
    taking().then(|| {
        canvas(|b, _, _| see(|s| s.pane = Some(b)), |_, _, _, _| {})
            .absolute()
            .inset_0()
    })
}

// The last child of the box around a password or key field, which has to be `relative`. Every such field needs it.
pub fn cover(c: &Colors) -> Option<Div> {
    taking().then(|| {
        div()
            .absolute()
            .inset_0()
            .px_2()
            .overflow_hidden()
            // The colours of borders and fills let what is under them through.
            .bg(c.surf_bg.alpha(1.))
            .text_size(tokens::TEXT_SMALL)
            .text_color(c.fg)
            .child(COVERED)
    })
}

// A web view lies over the window and is not in its frame.
pub fn web_view() {
    see(|s| s.web = true);
}

// Not while the shell is being updated: it draws the whole window.
pub fn take(window: &mut Window, cx: &mut App) -> Result<Taken, &'static str> {
    SEEN.set(Some(Seen::default()));
    // Without this a page that did not change would be put in as it was drawn last.
    window.refresh();
    window.draw(cx).clear(cx);
    let seen = SEEN.take().unwrap_or_default();
    let frame = window.render_to_image();
    window.refresh();
    let pane = seen.pane.ok_or("no page shows beside the chat")?;
    let frame = frame.map_err(|_| "Mekk could not draw it")?;
    Ok(Taken {
        image: cut(&frame, pane, window.scale_factor()).ok_or("the page has no room in the window")?,
        note: seen.web.then_some(NO_WEB),
    })
}

fn cut(frame: &RgbaImage, pane: Bounds<Pixels>, scale: f32) -> Option<RgbaImage> {
    let at = |p: Pixels| f32::from(p) * scale;
    // Whole pixels of the pane alone, none it shares with what is beside it.
    let (x, y) = (at(pane.left()).ceil() as u32, at(pane.top()).ceil() as u32);
    let right = (at(pane.right()).floor() as u32).min(frame.width());
    let bottom = (at(pane.bottom()).floor() as u32).min(frame.height());
    let (w, h) = (right.checked_sub(x)?, bottom.checked_sub(y)?);
    (w > 0 && h > 0).then(|| imageops::crop_imm(frame, x, y, w, h).to_image())
}

// The picture as the server takes it, smaller when it has to be. Slow, so not on the main thread.
pub fn encode(image: RgbaImage) -> Option<String> {
    png(image, MAX_BYTES).map(|b| base64(&b))
}

fn png(mut image: RgbaImage, most: usize) -> Option<Vec<u8>> {
    loop {
        let mut out = Cursor::new(Vec::new());
        image.write_to(&mut out, ImageFormat::Png).ok()?;
        if out.get_ref().len() <= most {
            return Some(out.into_inner());
        }
        let (w, h) = (image.width() * 3 / 4, image.height() * 3 / 4);
        if w == 0 || h == 0 {
            return None;
        }
        image = imageops::resize(&image, w, h, FilterType::Triangle);
    }
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for three in bytes.chunks(3) {
        let n = (0..3).fold(0, |n, i| n << 8 | u32::from(three.get(i).copied().unwrap_or(0)));
        for i in 0..4 {
            let letter = LETTERS[(n >> (18 - 6 * i)) as usize & 63];
            out.push(if i <= three.len() { letter as char } else { '=' });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use image::RgbaImage;

    use super::{base64, png};

    #[test]
    fn base64_as_the_server_reads_it() {
        for (text, want) in [
            ("", ""),
            ("M", "TQ=="),
            ("Ma", "TWE="),
            ("Man", "TWFu"),
            ("Many", "TWFueQ=="),
        ] {
            assert_eq!(base64(text.as_bytes()), want);
        }
        assert_eq!(base64(&[255, 254, 253]), "//79");
    }

    #[test]
    fn a_picture_that_is_too_large_gets_smaller() {
        // Noise, which a PNG can't pack.
        let mut n = 1u32;
        let noise = RgbaImage::from_fn(200, 100, |_, _| {
            n = n.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let [a, b, c, _] = n.to_be_bytes();
            image::Rgba([a, b, c, 255])
        });
        let out = png(noise, 20_000).expect("a picture");
        assert!(out.len() <= 20_000);
        let small = image::load_from_memory(&out).unwrap();
        assert!(
            small.width() < 200 && small.width() > small.height(),
            "{}",
            small.width()
        );
    }
}
