// The interface font, Inter. One file per weight: macOS gives a variable font only its default weight here.
use std::borrow::Cow;

use gpui_kit::App;

const FILES: [&[u8]; 8] = [
    include_bytes!("../../assets/fonts/Inter-Regular.ttf"),
    include_bytes!("../../assets/fonts/Inter-Italic.ttf"),
    include_bytes!("../../assets/fonts/Inter-Medium.ttf"),
    include_bytes!("../../assets/fonts/Inter-MediumItalic.ttf"),
    include_bytes!("../../assets/fonts/Inter-SemiBold.ttf"),
    include_bytes!("../../assets/fonts/Inter-SemiBoldItalic.ttf"),
    include_bytes!("../../assets/fonts/Inter-Bold.ttf"),
    include_bytes!("../../assets/fonts/Inter-BoldItalic.ttf"),
];

pub fn load(cx: &mut App) {
    if let Err(e) = cx.text_system().add_fonts(FILES.map(Cow::Borrowed).to_vec()) {
        eprintln!("interface font: {e}");
    }
}
