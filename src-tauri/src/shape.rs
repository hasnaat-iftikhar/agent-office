//! Keeps the open office in one shape while its edges are dragged. Tauri has no setting for this.

use tauri::{LogicalSize, WebviewWindow};

pub const RATIO: f64 = 4.0 / 3.0;
const SMALLEST: LogicalSize<f64> = LogicalSize::new(360.0, 360.0 / RATIO);

/// The largest office of the right shape inside a size, which may come from a version that let it be any shape.
pub fn fit(width: f64, height: f64) -> LogicalSize<f64> {
    let width = width.min(height * RATIO).max(SMALLEST.width).round();
    LogicalSize::new(width, (width / RATIO).round())
}

/// `on` for the office, off for the strip.
pub fn lock(window: &WebviewWindow, on: bool) -> tauri::Result<()> {
    window.set_min_size(on.then_some(SMALLEST))?;
    #[cfg(target_os = "macos")]
    macos(window, on)?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn macos(window: &WebviewWindow, on: bool) -> tauri::Result<()> {
    use objc2_app_kit::NSWindow;
    use objc2_foundation::NSSize;
    // SAFETY: Tauri owns the window for as long as `window` lives, and commands run on the main thread.
    let native = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    if on {
        native.setContentAspectRatio(NSSize::new(RATIO, 1.0));
    } else {
        // Setting increments is how AppKit clears an aspect ratio.
        native.setContentResizeIncrements(NSSize::new(1.0, 1.0));
    }
    Ok(())
}

/// Windows asks before each step of a drag, and takes the rectangle it is handed back.
#[cfg(windows)]
pub fn watch(window: &WebviewWindow) -> tauri::Result<()> {
    use windows::Win32::UI::Shell::SetWindowSubclass;
    // SAFETY: called on the thread that owns the window, and `sizing` needs no data of its own.
    let _ = unsafe { SetWindowSubclass(window.hwnd()?, Some(sizing), 0x0FF1, 0) };
    Ok(())
}

#[cfg(windows)]
unsafe extern "system" fn sizing(
    window: windows::Win32::Foundation::HWND,
    message: u32,
    edge: windows::Win32::Foundation::WPARAM,
    data: windows::Win32::Foundation::LPARAM,
    _id: usize,
    _own: usize,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::{LRESULT, RECT};
    use windows::Win32::UI::Shell::DefSubclassProc;
    use windows::Win32::UI::WindowsAndMessaging::{
        WMSZ_BOTTOM, WMSZ_TOP, WMSZ_TOPLEFT, WMSZ_TOPRIGHT, WM_SIZING,
    };
    if message != WM_SIZING {
        return DefSubclassProc(window, message, edge, data);
    }
    let area = &mut *(data.0 as *mut RECT);
    let (width, height) = (area.right - area.left, area.bottom - area.top);
    match edge.0 as u32 {
        WMSZ_TOP | WMSZ_BOTTOM => {
            area.right = area.left + (f64::from(height) * RATIO).round() as i32
        }
        WMSZ_TOPLEFT | WMSZ_TOPRIGHT => {
            area.top = area.bottom - (f64::from(width) / RATIO).round() as i32
        }
        _ => area.bottom = area.top + (f64::from(width) / RATIO).round() as i32,
    }
    LRESULT(1)
}
