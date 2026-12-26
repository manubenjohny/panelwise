//! Reads copied drawings from the clipboard exactly as the other program wrote them.
//!
//! A web page sees pictures and text there, and only a cleaned copy of an SVG without its
//! `<style>` block. Drawing programs offer better: Illustrator and Prism a PDF, Canvas X and
//! Office charts a Windows metafile (EMF). The page asks for them here, and only when the user
//! pastes onto a figure.

/// Larger clipboard drawings are refused (the page then pastes the picture version).
const MAX_BYTES: usize = 64 * 1024 * 1024;

/// A kind of vector drawing the figure page can place.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Drawing {
    Svg,
    Pdf,
    Emf,
}

impl Drawing {
    pub fn name(self) -> &'static str {
        match self {
            Drawing::Svg => "svg",
            Drawing::Pdf => "pdf",
            Drawing::Emf => "emf",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        [Drawing::Svg, Drawing::Pdf, Drawing::Emf]
            .into_iter()
            .find(|d| d.name() == name)
    }

    /// Names programs register for it. The metafile has a number of its own instead.
    #[cfg(windows)]
    fn format_names(self) -> &'static [&'static str] {
        match self {
            Drawing::Svg => &["image/svg+xml", "Scalable Vector Graphics"],
            Drawing::Pdf => &["Portable Document Format", "application/pdf", "PDF"],
            Drawing::Emf => &[],
        }
    }
}

/// The drawing in a clipboard block, or `None` when it holds something else. Clipboard memory is
/// often padded with zero bytes, which are dropped.
fn drawing_bytes(kind: Drawing, block: &[u8]) -> Option<Vec<u8>> {
    if kind == Drawing::Emf {
        return (block.len() >= 88 && &block[40..44] == b" EMF").then(|| block.to_vec());
    }
    let end = block.iter().rposition(|b| *b != 0).map_or(0, |i| i + 1);
    let block = &block[..end];
    let ok = match kind {
        Drawing::Svg => std::str::from_utf8(block).is_ok_and(|t| t.contains("<svg")),
        _ => block[..end.min(1024)].windows(5).any(|w| w == b"%PDF-"),
    };
    ok.then(|| block.to_vec())
}

/// Best first. An SVG says most about a drawing, except from Adobe programs: theirs has no real
/// size, while their PDF does.
fn best_first(svg: bool, pdf: bool, emf: bool, adobe: bool) -> Vec<Drawing> {
    let mut found = Vec::new();
    if svg {
        found.push(Drawing::Svg);
    }
    if pdf {
        found.insert(if adobe { 0 } else { found.len() }, Drawing::Pdf);
    }
    if emf {
        found.push(Drawing::Emf);
    }
    found
}

#[cfg(windows)]
mod win {
    use super::{best_first, drawing_bytes, Drawing, MAX_BYTES};
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Graphics::Gdi::GetEnhMetaFileBits;
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EnumClipboardFormats, GetClipboardData, GetClipboardFormatNameW,
        IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    pub const CF_ENHMETAFILE: u32 = 14;

    /// The open clipboard; closed when dropped.
    struct Clipboard;

    impl Clipboard {
        fn open() -> Option<Self> {
            // Another program can hold the clipboard for a moment.
            for _ in 0..20 {
                // SAFETY: no window is needed to read; closed by `drop` on this thread.
                if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                    return Some(Clipboard);
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            None
        }
    }

    impl Drop for Clipboard {
        fn drop(&mut self) {
            // SAFETY: only made after OpenClipboard succeeded on this thread.
            unsafe { CloseClipboard() };
        }
    }

    pub fn format_number(name: &str) -> u32 {
        let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
        // SAFETY: `name` is zero-terminated.
        unsafe { RegisterClipboardFormatW(name.as_ptr()) }
    }

    fn available(format: u32) -> bool {
        // SAFETY: takes any number.
        format != 0 && unsafe { IsClipboardFormatAvailable(format) } != 0
    }

    fn format_of(kind: Drawing) -> Option<u32> {
        if kind == Drawing::Emf {
            return available(CF_ENHMETAFILE).then_some(CF_ENHMETAFILE);
        }
        kind.format_names()
            .iter()
            .map(|n| format_number(n))
            .find(|f| available(*f))
    }

    /// Did an Adobe program make the copy?
    fn from_adobe() -> bool {
        let Some(_open) = Clipboard::open() else {
            return false;
        };
        let mut format = 0;
        loop {
            // SAFETY: the clipboard is open; the name is written within the buffer's length.
            unsafe {
                format = EnumClipboardFormats(format);
                if format == 0 {
                    return false;
                }
                let mut name = [0u16; 128];
                let n = GetClipboardFormatNameW(format, name.as_mut_ptr(), name.len() as i32);
                let name = String::from_utf16_lossy(&name[..n.max(0) as usize]);
                if name.to_ascii_lowercase().contains("adobe") || name == "AICB" {
                    return true;
                }
            }
        }
    }

    pub fn formats() -> Vec<Drawing> {
        let has = |kind| format_of(kind).is_some();
        let (svg, pdf) = (has(Drawing::Svg), has(Drawing::Pdf));
        best_first(svg, pdf, has(Drawing::Emf), svg && pdf && from_adobe())
    }

    pub fn read(kind: Drawing) -> Option<Vec<u8>> {
        let format = format_of(kind)?;
        let _open = Clipboard::open()?;
        // SAFETY: the clipboard stays open while its data is copied out. A metafile handle is
        // read with its own call; a memory block between GlobalLock and GlobalUnlock, within
        // GlobalSize bytes.
        unsafe {
            let handle = GetClipboardData(format);
            if handle.is_null() {
                return None;
            }
            if kind == Drawing::Emf {
                return metafile_bytes(handle);
            }
            let size = GlobalSize(handle);
            if size == 0 || size > MAX_BYTES {
                return None;
            }
            let data = GlobalLock(handle) as *const u8;
            if data.is_null() {
                return None;
            }
            let bytes = drawing_bytes(kind, std::slice::from_raw_parts(data, size));
            GlobalUnlock(handle);
            bytes
        }
    }

    /// # Safety
    /// `handle` must be a metafile handle from the open clipboard.
    unsafe fn metafile_bytes(handle: HANDLE) -> Option<Vec<u8>> {
        let size = GetEnhMetaFileBits(handle, 0, std::ptr::null_mut());
        if size == 0 || size as usize > MAX_BYTES {
            return None;
        }
        let mut bytes = vec![0u8; size as usize];
        let got = GetEnhMetaFileBits(handle, size, bytes.as_mut_ptr());
        bytes.truncate(got as usize);
        drawing_bytes(Drawing::Emf, &bytes)
    }
}

/// The kinds of drawing on the clipboard, best first.
pub fn formats() -> Vec<Drawing> {
    #[cfg(windows)]
    return win::formats();
    // Elsewhere the page uses the browser's own clipboard access.
    #[cfg(not(windows))]
    best_first(false, false, false, false)
}

/// The drawing on the clipboard in one of those kinds.
pub fn read(kind: Drawing) -> Option<Vec<u8>> {
    #[cfg(windows)]
    return win::read(kind);
    #[cfg(not(windows))]
    drawing_bytes(kind, &[]).filter(|b| b.len() <= MAX_BYTES)
}

#[cfg(test)]
mod tests {
    use super::*;

    const STYLED: &str = "<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"60mm\" height=\"45mm\"><style>.a{fill:red}</style><rect class=\"a\" width=\"5\" height=\"5\"/><text>\u{3bc}M</text></svg>";

    #[test]
    fn drops_padding_and_refuses_other_data() {
        let padded = |s: &[u8]| [s, &[0; 9]].concat();
        let read = |kind, block: &[u8]| drawing_bytes(kind, block);
        assert_eq!(
            read(Drawing::Svg, &padded(STYLED.as_bytes())).as_deref(),
            Some(STYLED.as_bytes())
        );
        for other in [&b""[..], &[0, 0, 0], b"not a drawing", b"<svg>\xff</svg>"] {
            assert_eq!(read(Drawing::Svg, other), None);
        }
        let pdf = b"%PDF-1.5\n%%EOF\n";
        assert_eq!(read(Drawing::Pdf, &padded(pdf)).as_deref(), Some(&pdf[..]));
        assert_eq!(read(Drawing::Pdf, STYLED.as_bytes()), None);
        let mut emf = vec![0u8; 100];
        assert_eq!(read(Drawing::Emf, &emf), None);
        emf[40..44].copy_from_slice(b" EMF");
        assert_eq!(read(Drawing::Emf, &emf).map(|b| b.len()), Some(100));
    }

    #[test]
    fn takes_the_pdf_first_from_adobe_programs_and_the_svg_first_from_others() {
        let names = |v: Vec<Drawing>| v.into_iter().map(Drawing::name).collect::<Vec<_>>();
        assert_eq!(
            names(best_first(true, true, true, true)),
            ["pdf", "svg", "emf"]
        );
        assert_eq!(
            names(best_first(true, true, true, false)),
            ["svg", "pdf", "emf"]
        );
        assert_eq!(names(best_first(false, false, true, false)), ["emf"]);
        assert!(best_first(false, false, false, true).is_empty());
        assert_eq!(Drawing::from_name("emf"), Some(Drawing::Emf));
        assert_eq!(Drawing::from_name("exe"), None);
    }

    /// The real Windows clipboard calls, on a clipboard of the test's own: every window station
    /// has a separate one, so whatever the person at this computer copied is left alone.
    #[cfg(windows)]
    #[test]
    fn reads_copied_drawings_unchanged_from_a_private_clipboard() {
        use super::win::{format_number, CF_ENHMETAFILE};
        use windows_sys::Win32::Graphics::Gdi::{CloseEnhMetaFile, CreateEnhMetaFileW, Rectangle};
        use windows_sys::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
        };
        use windows_sys::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
        };
        use windows_sys::Win32::System::StationsAndDesktops::{
            CreateWindowStationW, GetProcessWindowStation, GetUserObjectInformationW,
            SetProcessWindowStation, UOI_NAME,
        };

        const WINSTA_ALL_ACCESS: u32 = 0x37F;
        const PDF: &[u8] = b"%PDF-1.5\n%%EOF\n";

        unsafe fn put(name: &str, bytes: &[u8]) {
            let block = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            let to = GlobalLock(block) as *mut u8;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), to, bytes.len());
            GlobalUnlock(block);
            assert!(!SetClipboardData(format_number(name), block).is_null());
        }

        // SAFETY: plain Win32 calls with checked results; the original station is put back.
        unsafe {
            let own = GetProcessWindowStation();
            let private =
                CreateWindowStationW(std::ptr::null(), 0, WINSTA_ALL_ACCESS, std::ptr::null());
            assert!(
                !private.is_null(),
                "could not make a private window station"
            );
            // Never touch the clipboard of the desktop the person is working at.
            let mut station = [0u16; 128];
            let mut used = 0u32;
            assert_ne!(
                GetUserObjectInformationW(
                    private,
                    UOI_NAME,
                    station.as_mut_ptr().cast(),
                    std::mem::size_of_val(&station) as u32,
                    &mut used,
                ),
                0
            );
            let station = String::from_utf16_lossy(&station);
            assert!(!station.to_ascii_lowercase().starts_with("winsta0"));
            assert_ne!(SetProcessWindowStation(private), 0);

            // It outlives the test, so it may hold the drawings of an earlier run.
            assert_ne!(OpenClipboard(std::ptr::null_mut()), 0);
            EmptyClipboard();
            CloseClipboard();
            let nothing = (formats(), read(Drawing::Svg), read(Drawing::Emf));

            // As a plotting program copies: SVG, PDF and a metafile.
            assert_ne!(OpenClipboard(std::ptr::null_mut()), 0);
            put("image/svg+xml", STYLED.as_bytes());
            put("Portable Document Format", PDF);
            let dc = CreateEnhMetaFileW(
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
            );
            Rectangle(dc, 10, 10, 50, 40);
            assert!(!SetClipboardData(CF_ENHMETAFILE, CloseEnhMetaFile(dc)).is_null());
            CloseClipboard();
            let plain = formats();
            let svg = read(Drawing::Svg);
            let pdf = read(Drawing::Pdf);
            let emf = read(Drawing::Emf);

            // The same copy marked as Adobe's.
            assert_ne!(OpenClipboard(std::ptr::null_mut()), 0);
            put("ADOBE AI3", b"%!PS");
            CloseClipboard();
            let adobe = formats();
            assert_ne!(SetProcessWindowStation(own), 0);

            assert_eq!(nothing, (Vec::new(), None, None));
            assert_eq!(plain, [Drawing::Svg, Drawing::Pdf, Drawing::Emf]);
            assert_eq!(adobe, [Drawing::Pdf, Drawing::Svg, Drawing::Emf]);
            assert_eq!(svg.as_deref(), Some(STYLED.as_bytes()));
            assert_eq!(pdf.as_deref(), Some(PDF));
            let emf = emf.expect("metafile");
            assert_eq!(&emf[40..44], b" EMF");
            // Its length is the one its own header states: the whole file, nothing added.
            assert_eq!(
                u32::from_le_bytes(emf[48..52].try_into().unwrap()) as usize,
                emf.len()
            );
        }
    }
}
