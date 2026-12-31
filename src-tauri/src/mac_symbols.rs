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
