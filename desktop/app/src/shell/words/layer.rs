// The layers that let a test copy read its own window: over the text system, to know which characters a glyph stands
// for; over the atlas, to know which glyph or icon a tile holds; and over the window, to read the drawn frame's sprites.
use std::any::Any;
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::c_void;
use std::path::Path;
use std::ptr::NonNull;
use std::rc::Rc;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};

use futures_channel::oneshot;
use gpui_kit::*;
use raw_window_handle::{DisplayHandle, HandleError, HasDisplayHandle, HasWindowHandle, WindowHandle as RawHandle};
use serde_json::Value;

use super::inspect::Laid;
use super::{Mark, What};

#[derive(Clone)]
enum Tile {
    Glyph { text: String, origin: Point<f32>, em: f32 },
    Icon(String),
}

#[derive(Default)]
struct Known {
    chars: HashMap<(FontId, GlyphId), String>,
    tiles: HashMap<(AtlasTextureId, u32), Tile>,
    laid: Laid,
}

// The text system is used from several threads.
static KNOWN: LazyLock<Mutex<Known>> = LazyLock::new(Mutex::default);

fn known() -> MutexGuard<'static, Known> {
    KNOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

thread_local! {
    static READING: Cell<bool> = const { Cell::new(false) };
    static MARKS: RefCell<Vec<Mark>> = const { RefCell::new(Vec::new()) };
}

// The glyphs and icons of the frame drawn last, without those cut off by half or more.
pub fn marks(window: &Window) -> Vec<Mark> {
    let mut all = drawn(window);
    all.retain(|m| m.what != What::Button && m.clip.contains(&m.ink.center()));
    all
}

pub fn with_laid<T>(f: impl FnOnce(&Laid) -> T) -> T {
    f(&known().laid)
}

// All of the frame drawn last that shows in part. The window hands its scene out only to be made an image, so the layer
// takes it there.
pub fn drawn(window: &Window) -> Vec<Mark> {
    READING.set(true);
    let _ = window.render_to_image();
    READING.set(false);
    MARKS.take()
}

pub struct TextLayer(Arc<dyn PlatformTextSystem>);

impl TextLayer {
    pub fn over(real: Arc<dyn PlatformTextSystem>) -> Self {
        TEXT.set(Some(real.clone()));
        Self(real)
    }
}

// The characters each glyph of a line stands for: those up to where the next glyph starts.
fn clusters(text: &str, line: &LineLayout) -> Vec<((FontId, GlyphId), String)> {
    let glyphs = || {
        line.runs
            .iter()
            .flat_map(|r| r.glyphs.iter().map(move |g| (r.font_id, g)))
    };
    let mut starts: Vec<usize> = glyphs().map(|(_, g)| g.index).collect();
    starts.push(text.len());
    starts.sort_unstable();
    glyphs()
        .filter_map(|(font, g)| {
            let end = starts[starts.partition_point(|s| *s <= g.index)..].first()?;
            Some(((font, g.id), text.get(g.index..*end)?.to_owned()))
        })
        .collect()
}

macro_rules! hand_on {
    ($real:tt $(fn $name:ident($($arg:ident: $ty:ty),*) $(-> $ret:ty)?;)*) => {
        $(fn $name(&self, $($arg: $ty),*) $(-> $ret)? { self.$real.$name($($arg),*) })*
    };
}

macro_rules! hand_on_mut {
    ($real:tt $(fn $name:ident($($arg:ident: $ty:ty),*) $(-> $ret:ty)?;)*) => {
        $(fn $name(&mut self, $($arg: $ty),*) $(-> $ret)? { self.$real.$name($($arg),*) })*
    };
}

impl PlatformTextSystem for TextLayer {
    fn layout_line(&self, text: &str, font_size: Pixels, runs: &[FontRun]) -> LineLayout {
        let line = self.0.layout_line(text, font_size, runs);
        let mut known = known();
        for (glyph, chars) in clusters(text, &line) {
            known.chars.entry(glyph).or_insert(chars);
        }
        known.laid.add(text, f32::from(font_size), f32::from(line.width));
        line
    }

    hand_on! {
        0
        fn add_fonts(fonts: Vec<Cow<'static, [u8]>>) -> Result<()>;
        fn set_missing_glyph_sink(sink: Option<Arc<dyn MissingGlyphSink>>);
        fn all_font_names() -> Vec<String>;
        fn font_id(descriptor: &Font) -> Result<FontId>;
        fn prewarm_fonts(ids: &[FontId]);
        fn font_metrics(id: FontId) -> FontMetrics;
        fn typographic_bounds(font: FontId, glyph: GlyphId) -> Result<Bounds<f32>>;
        fn advance(font: FontId, glyph: GlyphId) -> Result<Size<f32>>;
        fn glyph_for_char(font: FontId, ch: char) -> Option<GlyphId>;
        fn glyph_raster_bounds(params: &RenderGlyphParams) -> Result<Bounds<DevicePixels>>;
        fn rasterize_glyph(params: &RenderGlyphParams, bounds: Bounds<DevicePixels>) -> Result<(Size<DevicePixels>, Vec<u8>)>;
        fn recommended_rendering_mode(font: FontId, size: Pixels) -> TextRenderingMode;
        fn glyph_dilation_for_color(color: Hsla) -> u8;
    }
}

struct AtlasLayer(Arc<dyn PlatformAtlas>, Arc<dyn PlatformTextSystem>);

impl AtlasLayer {
    fn name(&self, key: &AtlasKey) -> Option<Tile> {
        match key {
            AtlasKey::Glyph(p) => {
                let origin = self.1.glyph_raster_bounds(p).ok()?.origin;
                Some(Tile::Glyph {
                    text: known().chars.get(&(p.font_id, p.glyph_id))?.clone(),
                    origin: point(origin.x.0 as f32, origin.y.0 as f32),
                    em: f32::from(p.font_size),
                })
            }
            AtlasKey::Svg(p) => Path::new(p.path.as_ref())
                .file_stem()
                .map(|n| Tile::Icon(n.to_string_lossy().into_owned())),
            AtlasKey::Image(_) => None,
        }
    }
}

impl PlatformAtlas for AtlasLayer {
    fn get_or_insert_with<'a>(
        &self,
        key: AtlasKey,
        build: &mut dyn FnMut() -> Result<Option<(Size<DevicePixels>, Cow<'a, [u8]>)>>,
    ) -> Result<Option<AtlasTile>> {
        let name = self.name(&key);
        let tile = self.0.get_or_insert_with(key, build)?;
        if let Some(tile) = &tile {
            let at = (tile.texture_id, tile.tile_id.0);
            // A tile number is used again once its picture is dropped.
            match name {
                Some(name) => known().tiles.insert(at, name),
                None => known().tiles.remove(&at),
            };
        }
        Ok(tile)
    }

    hand_on! {
        0
        fn remove(key: &AtlasKey);
        fn remove_where(predicate: &mut dyn FnMut(&AtlasKey) -> bool);
        fn texture_bytes(id: AtlasTextureId) -> usize;
        fn take_glyphs_invalidated() -> bool;
        fn contains(key: &AtlasKey) -> bool;
    }
}

type Area = Bounds<ScaledPixels>;

// A rounded box up to this high, in points, is taken for a button.
const BUTTON: f32 = 60.;

// The sprites that name a glyph or icon and the buttons, in window points, without those covered by a solid quad.
fn read(scene: &Scene, scale: f32) -> Vec<Mark> {
    let known = known();
    let covers: Vec<(DrawOrder, Area)> = scene
        .quads
        .iter()
        .filter(|q| q.background.as_solid().is_some_and(|c| c.is_opaque()))
        .map(|q| (q.order, q.bounds.intersect(&q.content_mask.bounds)))
        .collect();
    let points = |a: Area| {
        Bounds::new(
            a.origin.map(|v| v.0 / scale),
            size(a.size.width.0 / scale, a.size.height.0 / scale),
        )
    };
    // The middle of what shows of it is covered.
    let covered = |order: DrawOrder, area: Area, mask: Area| {
        let whole = area.center();
        let middle = if mask.contains(&whole) {
            whole
        } else {
            area.intersect(&mask).center()
        };
        covers.iter().any(|(o, q)| *o > order && q.contains(&middle))
    };
    let mono = scene
        .monochrome_sprites
        .iter()
        .map(|s| (s.order, s.tile, s.bounds, s.content_mask.bounds));
    let sub = scene
        .subpixel_sprites
        .iter()
        .map(|s| (s.order, s.tile, s.bounds, s.content_mask.bounds));
    let sprites = mono.chain(sub).filter_map(|(order, tile, area, mask)| {
        if covered(order, area, mask) {
            return None;
        }
        let ink = points(area);
        let (what, x, y, em) = match known.tiles.get(&(tile.texture_id, tile.tile_id.0))? {
            Tile::Glyph { text, origin, em } => (
                What::Text(text.clone()),
                ink.left() - origin.x / scale,
                ink.top() - origin.y / scale,
                *em,
            ),
            Tile::Icon(name) => (What::Icon(name.clone()), ink.left(), ink.center().y, ink.size.height),
        };
        Some(Mark {
            what,
            x,
            right: ink.right(),
            y,
            em,
            ink,
            clip: points(mask),
        })
    });
    let buttons = scene.quads.iter().filter_map(|q| {
        let (ink, mask) = (points(q.bounds), q.content_mask.bounds);
        let seen = !q.background.is_transparent() || !q.border_color.is_transparent();
        let button = seen && q.corner_radii.top_left.0 > 0. && ink.size.height <= BUTTON;
        (button && !covered(q.order, q.bounds, mask)).then(|| Mark {
            what: What::Button,
            x: ink.left(),
            right: ink.right(),
            y: ink.center().y,
            em: ink.size.height,
            ink,
            clip: points(mask),
        })
    });
    sprites.chain(buttons).collect()
}

pub struct WindowLayer {
    real: Box<dyn PlatformWindow>,
    atlas: Arc<dyn PlatformAtlas>,
}

impl WindowLayer {
    #[expect(
        clippy::arc_with_non_send_sync,
        reason = "gpui asks for an Arc and keeps it on the main thread"
    )]
    pub fn over(real: Box<dyn PlatformWindow>, text: Arc<dyn PlatformTextSystem>) -> Box<dyn PlatformWindow> {
        let atlas = Arc::new(AtlasLayer(real.sprite_atlas(), text));
        Box::new(Self { real, atlas })
    }
}

impl HasWindowHandle for WindowLayer {
    fn window_handle(&self) -> std::result::Result<RawHandle<'_>, HandleError> {
        self.real.window_handle()
    }
}

impl HasDisplayHandle for WindowLayer {
    fn display_handle(&self) -> std::result::Result<DisplayHandle<'_>, HandleError> {
        self.real.display_handle()
    }
}

impl PlatformWindow for WindowLayer {
    fn sprite_atlas(&self) -> Arc<dyn PlatformAtlas> {
        self.atlas.clone()
    }

    fn render_to_image(&self, scene: &Scene) -> Result<image::RgbaImage> {
        if READING.get() {
            MARKS.set(read(scene, self.real.scale_factor()));
            anyhow::bail!("read, not rendered");
        }
        self.real.render_to_image(scene)
    }

    unsafe fn attach_native_view(&self, id: NativeViewId, view: NonNull<c_void>) -> Option<Box<dyn Any>> {
        // SAFETY: the caller's promise about `view` is handed on with it.
        unsafe { self.real.attach_native_view(id, view) }
    }

    // As in `shell::system`: every method without a default, and those the Mac's window overrides.
    hand_on! {
        real
        fn bounds() -> Bounds<Pixels>;
        fn is_maximized() -> bool;
        fn window_bounds() -> WindowBounds;
        fn content_size() -> Size<Pixels>;
        fn scale_factor() -> f32;
        fn appearance() -> WindowAppearance;
        fn display() -> Option<Rc<dyn PlatformDisplay>>;
        fn mouse_position() -> Point<Pixels>;
        fn modifiers() -> Modifiers;
        fn capslock() -> Capslock;
        fn prompt(level: PromptLevel, msg: &str, detail: Option<&str>, answers: &[PromptButton]) -> Option<oneshot::Receiver<usize>>;
        fn activate();
        fn request_attention();
        fn is_active() -> bool;
        fn visibility() -> WindowVisibility;
        fn is_hovered() -> bool;
        fn background_appearance() -> WindowBackgroundAppearance;
        fn set_background_appearance(background_appearance: WindowBackgroundAppearance);
        fn minimize();
        fn zoom();
        fn toggle_fullscreen();
        fn is_fullscreen() -> bool;
        fn debug_state() -> Value;
        fn frame_waker() -> Option<Rc<dyn Fn()>>;
        fn on_request_frame(callback: Box<dyn FnMut(RequestFrameOptions)>);
        fn on_input(callback: Box<dyn FnMut(PlatformInput) -> DispatchEventResult>);
        fn on_active_status_change(callback: Box<dyn FnMut(bool)>);
        fn on_visibility_change(callback: Box<dyn FnMut(WindowVisibility)>);
        fn on_hover_status_change(callback: Box<dyn FnMut(bool)>);
        fn on_resize(callback: Box<dyn FnMut(Size<Pixels>, f32)>);
        fn on_moved(callback: Box<dyn FnMut()>);
        fn on_display_changed(callback: Box<dyn FnMut()>);
        fn on_should_close(callback: Box<dyn FnMut() -> bool>);
        fn on_hit_test_window_control(callback: Box<dyn FnMut() -> Option<WindowControlArea>>);
        fn on_close(callback: Box<dyn FnOnce()>);
        fn set_focused_native_view(id: Option<NativeViewId>);
        fn on_hit_test_native_view(callback: Box<dyn FnMut(Point<Pixels>) -> Option<NativeViewId>>);
        fn on_native_view_focused(callback: Box<dyn FnMut(NativeViewId)>);
        fn on_key_down_before_native_view(callback: Box<dyn FnMut(KeyDownEvent) -> bool>);
        fn on_appearance_changed(callback: Box<dyn FnMut()>);
        fn draw(scene: &Scene);
        fn schedule_frame();
        fn is_subpixel_rendering_supported() -> bool;
        fn get_title() -> String;
        fn tabbed_windows() -> Option<Vec<SystemWindowTab>>;
        fn tab_bar_visible() -> bool;
        fn set_document_path(path: Option<&Path>);
        fn can_preview_files() -> bool;
        fn preview_file(path: &Path, dismiss_keystrokes: Vec<KeybindingKeystroke>);
        fn toggle_simple_fullscreen();
        fn is_simple_fullscreen() -> bool;
        fn set_traffic_light_position(position: Point<Pixels>);
        fn set_native_titlebar_visibility(visible: bool);
        fn show_character_palette();
        fn titlebar_double_click(is_resizable: bool, is_minimizable: bool);
        fn on_move_tab_to_new_window(callback: Box<dyn FnMut()>);
        fn on_merge_all_windows(callback: Box<dyn FnMut()>);
        fn on_select_previous_tab(callback: Box<dyn FnMut()>);
        fn on_select_next_tab(callback: Box<dyn FnMut()>);
        fn on_toggle_tab_bar(callback: Box<dyn FnMut()>);
        fn merge_all_windows();
        fn move_tab_to_new_window();
        fn toggle_window_tab_overview();
        fn set_tabbing_identifier(identifier: Option<String>);
        fn native_window_state() -> Option<Vec<u8>>;
        fn restore_native_window_state(state: &[u8]);
        fn start_window_move();
        fn can_start_external_drag() -> bool;
        fn start_external_drag(payload: &ExternalDragPayload) -> bool;
        fn gpu_specs() -> Option<GpuSpecs>;
        fn update_ime_position(bounds: Bounds<Pixels>);
        fn play_system_bell();
        fn a11y_init(callbacks: A11yCallbacks);
        fn a11y_tree_update(tree_update: accesskit::TreeUpdate);
        fn a11y_update_window_bounds();
    }

    hand_on_mut! {
        real
        fn resize(size: Size<Pixels>);
        fn set_input_handler(input_handler: PlatformInputHandler);
        fn take_input_handler() -> Option<PlatformInputHandler>;
        fn set_title(title: &str);
        fn set_edited(edited: bool);
        fn set_app_id(app_id: &str);
    }
}

thread_local! {
    static TEXT: RefCell<Option<Arc<dyn PlatformTextSystem>>> = const { RefCell::new(None) };
}

// Black text on `out`, its baseline at `y`. Nothing without the Mac's text system, as in a unit test.
pub fn write(out: &mut image::RgbaImage, text: &str, x: u32, y: u32) {
    let Some(system) = TEXT.with_borrow(Clone::clone) else {
        return;
    };
    let Ok(id) = system.font_id(&font(".SystemUIFont")) else {
        return;
    };
    let size = px(26.);
    let runs = [FontRun {
        len: text.len(),
        font_id: id,
    }];
    for run in &system.layout_line(text, size, &runs).runs {
        for glyph in run.glyphs.iter() {
            let params = RenderGlyphParams {
                font_id: run.font_id,
                glyph_id: glyph.id,
                font_size: size,
                subpixel_variant: point(0, 0),
                scale_factor: 1.,
                is_emoji: false,
                subpixel_rendering: false,
                dilation: 0,
            };
            let Ok(area) = system.glyph_raster_bounds(&params) else {
                continue;
            };
            let Ok((size, alpha)) = system.rasterize_glyph(&params, area) else {
                continue;
            };
            let left = i64::from(x) + f32::from(glyph.position.x).round() as i64 + i64::from(area.origin.x.0);
            let top = i64::from(y) + i64::from(area.origin.y.0);
            let wide = size.width.0.max(1) as usize;
            for (i, a) in alpha.iter().enumerate() {
                let (px, py) = (left + (i % wide) as i64, top + (i / wide) as i64);
                let at = u32::try_from(px).ok().zip(u32::try_from(py).ok());
                if let Some(p) = at.and_then(|(px, py)| out.get_pixel_mut_checked(px, py)) {
                    for c in &mut p.0[..3] {
                        *c = (u32::from(*c) * u32::from(255 - a) / 255) as u8;
                    }
                }
            }
        }
    }
}
