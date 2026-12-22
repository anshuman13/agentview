// Several pictures with a label over each, in one PNG.
use std::path::PathBuf;

use image::imageops::{overlay, thumbnail};
use image::{Rgba as Pixel, RgbaImage};

use super::layer;

const GAP: u32 = 16;
const LABEL: u32 = 40;
const BACK: Pixel<u8> = Pixel([120, 120, 120, 255]);

#[derive(Debug, PartialEq)]
pub struct Sheet {
    pub out: PathBuf,
    pub columns: u32,
    // A picture's width on the sheet, in pixels.
    pub width: u32,
    pub cells: Vec<(String, PathBuf)>,
}

// The path of the sheet, "columns width", then "label<tab>path" for each picture.
pub fn parse(body: &str) -> Option<Sheet> {
    let mut lines = body.lines();
    let out = PathBuf::from(lines.next()?);
    let (columns, width) = lines.next()?.split_once(' ')?;
    let (columns, width) = (columns.parse().ok()?, width.parse().ok()?);
    let cells = lines
        .map(|l| {
            l.split_once('\t')
                .map(|(label, path)| (label.to_owned(), PathBuf::from(path)))
        })
        .collect::<Option<Vec<_>>>()?;
    (out.is_absolute() && columns > 0 && width > 0 && !cells.is_empty()).then_some(Sheet {
        out,
        columns,
        width,
        cells,
    })
}

pub fn write(sheet: &Sheet) -> anyhow::Result<()> {
    let width = sheet.width;
    // Reading a full picture takes far longer than the rest, so each has its own thread.
    let small = std::thread::scope(|s| {
        let reads: Vec<_> = sheet
            .cells
            .iter()
            .map(|(_, path)| {
                s.spawn(move || -> anyhow::Result<RgbaImage> {
                    let full = image::open(path)?.into_rgba8();
                    let height = (u64::from(full.height()) * u64::from(width) / u64::from(full.width())) as u32;
                    Ok(thumbnail(&full, width, height.max(1)))
                })
            })
            .collect();
        reads
            .into_iter()
            .map(|r| r.join().map_err(|_| anyhow::anyhow!("a picture could not be read"))?)
            .collect::<anyhow::Result<Vec<_>>>()
    })?;
    let tall = small.iter().map(RgbaImage::height).max().unwrap_or(0) + LABEL + GAP;
    let columns = sheet.columns.min(small.len() as u32);
    let rows = (small.len() as u32).div_ceil(columns);
    let mut out = RgbaImage::from_pixel(columns * (width + GAP) + GAP, rows * tall + GAP, BACK);
    for (i, (picture, (label, _))) in small.iter().zip(&sheet.cells).enumerate() {
        let (column, row) = (i as u32 % columns, i as u32 / columns);
        let (x, y) = (GAP + column * (width + GAP), GAP + row * tall);
        layer::write(&mut out, label, x, y + LABEL - 12);
        overlay(&mut out, picture, i64::from(x), i64::from(y + LABEL));
    }
    out.save(&sheet.out)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Pixel, RgbaImage, Sheet, parse, write};

    #[test]
    fn a_sheet_is_a_path_a_grid_and_labelled_pictures() {
        let sheet = parse("/tmp/s.png\n2 480\nhome, light\t/tmp/a.png").unwrap();
        assert_eq!((sheet.columns, sheet.width), (2, 480));
        assert_eq!(sheet.cells, [("home, light".to_owned(), "/tmp/a.png".into())]);
        assert_eq!(parse("s.png\n2 480\na\t/tmp/a.png"), None);
        assert_eq!(parse("/tmp/s.png\n2 480"), None);
        assert_eq!(parse("/tmp/s.png\n0 480\na\t/tmp/a.png"), None);
    }

    #[test]
    fn pictures_lie_in_a_grid() {
        let dir = std::env::temp_dir().join(format!("agentview-sheet-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let red = Pixel([255, 0, 0, 255]);
        RgbaImage::from_pixel(200, 100, red).save(dir.join("a.png")).unwrap();
        let cell = |n: &str| (n.to_owned(), dir.join("a.png"));
        let out = dir.join("sheet.png");
        let sheet = Sheet {
            out: out.clone(),
            columns: 2,
            width: 100,
            cells: vec![cell("a"), cell("b"), cell("c")],
        };
        write(&sheet).unwrap();
        let made = image::open(&out).unwrap().into_rgba8();
        assert_eq!(made.dimensions(), (248, 2 * 106 + 16));
        assert_eq!(*made.get_pixel(20, 60), red);
        assert_eq!(*made.get_pixel(20, 170), red);
        assert_ne!(*made.get_pixel(140, 170), red);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
