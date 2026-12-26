//! Reads a copied SVG drawing from the clipboard exactly as the other program wrote it.
//!
//! A web page only gets a cleaned copy of an SVG on the clipboard, without its `<style>` block,
//! so a drawing coloured through styles would paste in the wrong colours. The page asks for the
//! original here, and only when the user pastes onto a figure.

/// Larger clipboard drawings are refused (the page then pastes the picture version).
const MAX_SVG_BYTES: usize = 64 * 1024 * 1024;

/// The SVG text in a clipboard block: clipboard memory is often padded with zero bytes.
fn svg_text(bytes: &[u8]) -> Option<String> {
    let end = bytes.iter().rposition(|b| *b != 0).map_or(0, |i| i + 1);
    let bytes = &bytes[..end];
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let text = std::str::from_utf8(bytes).ok()?;
    text.contains("<svg").then(|| text.to_string())
}

/// The SVG on the clipboard, or `None` when there is none.
#[cfg(windows)]
pub fn read_svg() -> Option<String> {
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        RegisterClipboardFormatW,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    struct Closer;
    impl Drop for Closer {
        fn drop(&mut self) {
            // SAFETY: only made after OpenClipboard succeeded on this thread.
            unsafe { CloseClipboard() };
        }
    }

    let name: Vec<u16> = "image/svg+xml\0".encode_utf16().collect();
    // SAFETY: `name` is zero-terminated. The block is read between GlobalLock and GlobalUnlock,
    // within GlobalSize bytes, while the clipboard is open.
    unsafe {
        let format = RegisterClipboardFormatW(name.as_ptr());
        if format == 0 || IsClipboardFormatAvailable(format) == 0 {
            return None;
        }
        // Another program can hold the clipboard for a moment.
        let mut open = false;
        for _ in 0..20 {
            if OpenClipboard(std::ptr::null_mut()) != 0 {
                open = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        if !open {
            return None;
        }
        let _closer = Closer;
        let handle = GetClipboardData(format);
        if handle.is_null() {
            return None;
        }
        let size = GlobalSize(handle);
        if size == 0 || size > MAX_SVG_BYTES {
            return None;
        }
        let data = GlobalLock(handle) as *const u8;
        if data.is_null() {
            return None;
        }
        let text = svg_text(std::slice::from_raw_parts(data, size));
        GlobalUnlock(handle);
        text
    }
}

/// Elsewhere the page uses the browser's own clipboard access.
#[cfg(not(windows))]
pub fn read_svg() -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const STYLED: &str = "<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"60mm\" height=\"45mm\"><style>.a{fill:red}</style><rect class=\"a\" width=\"5\" height=\"5\"/><text>\u{3bc}M</text></svg>";

    #[test]
    fn svg_text_drops_padding_and_byte_order_mark_and_refuses_other_data() {
        let mut padded = b"\xEF\xBB\xBF".to_vec();
        padded.extend_from_slice(STYLED.as_bytes());
        padded.extend_from_slice(&[0; 9]);
        assert_eq!(svg_text(&padded).as_deref(), Some(STYLED));
        assert_eq!(svg_text(b""), None);
        assert_eq!(svg_text(&[0, 0, 0]), None);
        assert_eq!(svg_text(b"not a drawing"), None);
        assert_eq!(svg_text(b"<svg>\xff</svg>"), None);
    }

    /// The real Windows clipboard calls, on a clipboard of the test's own: every window station
    /// has a separate one, so whatever the person at this computer copied is left alone.
    #[cfg(windows)]
    #[test]
    fn reads_a_copied_svg_unchanged_from_a_private_clipboard() {
        use windows_sys::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW,
            SetClipboardData,
        };
        use windows_sys::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
        };
        use windows_sys::Win32::System::StationsAndDesktops::{
            CreateWindowStationW, GetProcessWindowStation, GetUserObjectInformationW,
            SetProcessWindowStation, UOI_NAME,
        };

        const WINSTA_ALL_ACCESS: u32 = 0x37F;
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

            // It outlives the test, so it may hold the drawing of an earlier run.
            assert_ne!(OpenClipboard(std::ptr::null_mut()), 0);
            EmptyClipboard();
            CloseClipboard();
            let nothing = read_svg();

            let name: Vec<u16> = "image/svg+xml\0".encode_utf16().collect();
            let format = RegisterClipboardFormatW(name.as_ptr());
            assert_ne!(OpenClipboard(std::ptr::null_mut()), 0);
            EmptyClipboard();
            let block = GlobalAlloc(GMEM_MOVEABLE, STYLED.len());
            let to = GlobalLock(block) as *mut u8;
            std::ptr::copy_nonoverlapping(STYLED.as_ptr(), to, STYLED.len());
            GlobalUnlock(block);
            let set = SetClipboardData(format, block);
            CloseClipboard();

            let copied = read_svg();
            assert_ne!(SetProcessWindowStation(own), 0);

            assert_eq!(nothing, None);
            assert!(!set.is_null());
            assert_eq!(copied.as_deref(), Some(STYLED));
        }
    }
}
