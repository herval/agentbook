//! Your theme's icon (scripts/desktop-icons.ts), on the window and in the tray, where a dot says something waits on you;
//! and the count over the taskbar's icon.

use tauri::image::Image;

macro_rules! themes {
    ($($id:literal),*) => {
        fn png(theme: &str, tray: bool) -> &'static [u8] {
            match theme {
                $($id => if tray { include_bytes!(concat!("../icons/tray/", $id, ".png")) } else { include_bytes!(concat!("../ui/themes/", $id, ".png")) },)*
                // One this app is too old to have.
                _ => png(crate::saved::THEME, tray),
            }
        }
        #[cfg(test)]
        const IDS: &[&str] = &[$($id),*];
    };
}
// THEMES in plugin/shared/themes.ts.
themes!("getaway", "cutout", "slip", "courier", "longhand", "crt", "original");

pub fn window(theme: &str) -> Image<'static> {
    Image::from_bytes(png(theme, false)).expect("an icon")
}

pub fn tray(theme: &str, waits: bool) -> Image<'static> {
    let icon = Image::from_bytes(png(theme, true)).expect("an icon");
    if !waits {
        return icon;
    }
    let (w, h) = (icon.width(), icon.height());
    let mut px = icon.rgba().to_vec();
    // In the corner, with a ring of nothing around the dot to keep them apart.
    let (cx, cy, r) = (w as f32 - 8.0, h as f32 - 8.0, 7.0);
    for y in 0..h {
        for x in 0..w {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            let p = &mut px[((y * w + x) * 4) as usize..][..4];
            let ring = (r + 2.5 - d).clamp(0.0, 1.0);
            p[3] = (p[3] as f32 * (1.0 - ring)) as u8;
            let dot = (r + 0.5 - d).clamp(0.0, 1.0);
            if dot > 0.0 {
                p.copy_from_slice(&[0xd3, 0x30, 0x2f, (255.0 * dot) as u8]);
            }
        }
    }
    Image::new_owned(px, w, h)
}

#[cfg(windows)]
pub fn count(n: i64) -> Option<Image<'static>> {
    let png: &[u8] = match n {
        ..=0 => return None,
        1 => include_bytes!("../icons/count/1.png"),
        2 => include_bytes!("../icons/count/2.png"),
        3 => include_bytes!("../icons/count/3.png"),
        4 => include_bytes!("../icons/count/4.png"),
        5 => include_bytes!("../icons/count/5.png"),
        6 => include_bytes!("../icons/count/6.png"),
        7 => include_bytes!("../icons/count/7.png"),
        8 => include_bytes!("../icons/count/8.png"),
        9 => include_bytes!("../icons/count/9.png"),
        _ => include_bytes!("../icons/count/9-up.png"),
    };
    Image::from_bytes(png).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_theme_has_its_icon() {
        for id in IDS {
            assert_eq!((window(id).width(), tray(id, false).width()), (256, 32), "{id}");
        }
        assert_eq!(tray("none yet", false).rgba(), tray("cutout", false).rgba());
        let (plain, dotted) = (tray("slip", false), tray("slip", true));
        assert_ne!(plain.rgba(), dotted.rgba());
        // The middle of the dot, and the far corner.
        assert_eq!(dotted.rgba()[(24 * 32 + 24) * 4..][..4], [0xd3, 0x30, 0x2f, 255]);
        assert_eq!(plain.rgba()[..4], dotted.rgba()[..4]);
    }
}
