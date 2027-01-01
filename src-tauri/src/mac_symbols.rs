use serde_json::Value;
/// Synchronous Tauri commands run on the window thread, as required by AppKit.
#[tauri::command]
pub fn studio_symbols(names: Vec<String>) -> Option<Value> {
    #[cfg(target_os = "macos")]
    {
        use std::ffi::{c_char, CStr, CString};
        extern "C" {
            fn yeet_symbols(names: *const c_char) -> *mut c_char;
            fn yeet_free_symbols(value: *mut c_char);
        }
        if names.len() > 96
            || names
                .iter()
                .any(|s| s.len() > 64 || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'.'))
        {
            return None;
        }
        let request = CString::new(names.join(",")).ok()?;
        // SAFETY: the request lives for the call. The bridge returns either null
        // or a NUL-terminated strdup buffer released exactly once below.
        unsafe {
            let result = yeet_symbols(request.as_ptr());
            if result.is_null() {
                return None;
            }
            let data = serde_json::from_slice(CStr::from_ptr(result).to_bytes()).ok();
            yeet_free_symbols(result);
            data
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = names;
        None
    }
}

#[tauri::command]
pub fn editor_fonts() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        use std::ffi::{c_char, CStr};
        extern "C" {
            fn yeet_font_families() -> *mut c_char;
            fn yeet_free_symbols(value: *mut c_char);
        }
        // SAFETY: AppKit returns an owned NUL-terminated JSON buffer on the UI thread.
        unsafe {
            let data = yeet_font_families();
            if data.is_null() {
                return vec![];
            }
            let families =
                serde_json::from_slice(CStr::from_ptr(data).to_bytes()).unwrap_or_default();
            yeet_free_symbols(data);
            families
        }
    }
    #[cfg(windows)]
    {
        crate::win::font_families()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        vec![]
    }
}
