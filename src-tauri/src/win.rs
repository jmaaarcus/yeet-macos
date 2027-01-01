// Windows-specific filesystem and process operations. Project-relative paths
// still use forward slashes in the editor and in LaTeX sources.
use crate::{error, Result};
use std::{
    env,
    ffi::OsString,
    fs::{File, Metadata, OpenOptions},
    os::windows::{
        ffi::OsStringExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
};
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::*,
        System::Com::*,
        UI::Shell::{
            FileOperation, IFileOperation, IShellItem, SHCreateItemFromParsingName,
            FOFX_RECYCLEONDELETE, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        },
    },
};

pub fn reparse(m: &Metadata) -> bool {
    m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
}

pub fn open(path: &Path) -> std::io::Result<File> {
    OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES.0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)
}

pub fn identity(path: &Path) -> Result<(u64, u64)> {
    let file = open(path).map_err(error)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle stays open and the output spans the entire struct.
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
        .map_err(error)?;
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err("Choose a regular file or folder.".into());
    }
    Ok((
        info.dwVolumeSerialNumber.into(),
        (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
    ))
}

pub fn current(file: &File) -> Option<PathBuf> {
    let mut buf = vec![0; 32768];
    // SAFETY: Win32 receives a live handle and the full writable slice.
    let len = unsafe {
        GetFinalPathNameByHandleW(
            HANDLE(file.as_raw_handle()),
            &mut buf,
            GETFINALPATHNAMEBYHANDLE_FLAGS(0),
        )
    } as usize;
    if len == 0 || len >= buf.len() {
        return None;
    }
    let path = PathBuf::from(OsString::from_wide(&buf[..len]));
    (path.canonicalize().ok()? == path).then_some(path)
}

pub fn free_space(dir: &Path) -> Result<u64> {
    let mut bytes = 0;
    // SAFETY: the temporary wide path and available-byte count are live for the call.
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(dir), Some(&mut bytes), None, None) }
        .map_err(error)?;
    Ok(bytes)
}

pub fn rename(src: &Path, dst: &Path) -> Result<()> {
    // MoveFileW never replaces an existing destination.
    unsafe { MoveFileW(&HSTRING::from(src), &HSTRING::from(dst)) }.map_err(error)
}

pub fn recycle(path: &Path) -> Result<()> {
    let name = HSTRING::from(dunce::simplified(path));
    // Use a dedicated STA, even when called from a multithreaded Tauri worker.
    std::thread::spawn(move || -> Result<()> {
        // SAFETY: keep the apartment alive until both COM objects are released.
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED)
                .ok()
                .map_err(error)?;
            let result = (|| -> windows::core::Result<bool> {
                let item: IShellItem = SHCreateItemFromParsingName(&name, None)?;
                let op: IFileOperation =
                    CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
                op.SetOperationFlags(
                    FOFX_RECYCLEONDELETE | FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI,
                )?;
                op.DeleteItem(&item, None)?;
                op.PerformOperations()?;
                Ok(!op.GetAnyOperationsAborted()?.as_bool())
            })();
            CoUninitialize();
            if result.map_err(error)? {
                Ok(())
            } else {
                Err("Could not move the item to the Recycle Bin.".into())
            }
        }
    })
    .join()
    .map_err(|_| "Recycle Bin unavailable.")??;
    if path.try_exists().map_err(error)? {
        return Err("The original item is still on disk.".into());
    }
    Ok(())
}

pub fn component(s: &str) -> bool {
    let stem = s
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let device = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"))
        .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit());
    !device
        && !s.ends_with([' ', '.'])
        && !s.contains(['<', '>', '|', '?', '*', '"'])
        && !matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
}

const HIDDEN: u32 = 0x08000000;

pub fn tex(tool: &str, dir: &Path, bin: &Path) -> Result<Command> {
    // Resolve before spawning, never search the project or its temporary copy.
    let mut paths: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute() && p.is_dir())
        .collect();
    let executable = bin.join(format!("{tool}.exe"));
    if !executable.is_file() {
        return Err(format!(
            "The selected LaTeX distribution does not include {tool}."
        ));
    }
    paths.insert(0, bin.to_owned());
    let mut cmd = Command::new(executable);
    cmd.creation_flags(HIDDEN).env_clear();
    for key in [
        "SystemRoot",
        "WINDIR",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "COMSPEC",
        "PATHEXT",
        "PROGRAMDATA",
        "ProgramFiles",
        "SystemDrive",
    ] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    cmd.env("PATH", env::join_paths(paths).map_err(error)?)
        .env("TEMP", dir)
        .env("TMP", dir)
        .env("NoDefaultCurrentDirectoryInExePath", "1");
    Ok(cmd)
}

pub fn stop(child: &mut Child) {
    if let Some(root) = env::var_os("SystemRoot") {
        let _ = Command::new(PathBuf::from(root).join("System32/taskkill.exe"))
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(HIDDEN)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_paths_and_project_handle_follow_renames() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let before = dir.join("đề");
        let after = dir.join("renamed");
        std::fs::create_dir(&before).unwrap();
        let handle = open(&before).unwrap();
        let token = identity(&before).unwrap();
        rename(&before, &after).unwrap();
        assert_eq!(current(&handle).unwrap(), after);
        assert_eq!(identity(&after).unwrap(), token);
        assert!(free_space(&dir).unwrap() > 0);
        assert_eq!(
            crate::relative(Path::new(r"folder\part 2.tex")),
            "folder/part 2.tex"
        );
        for name in [
            "con", "Nul.tex", "COM1", "PRN.pdf", "bad.", "bad?", "LPT3.sty",
        ] {
            assert!(!component(name));
        }
        assert!(component("hình part 1.tex"));
    }
}

pub fn font_families() -> Vec<String> {
    use windows::Win32::{Foundation::LPARAM, Graphics::Gdi::*};
    unsafe extern "system" fn collect(
        font: *const LOGFONTW,
        _: *const TEXTMETRICW,
        _: u32,
        context: LPARAM,
    ) -> i32 {
        // SAFETY: GDI calls this synchronously with a LOGFONTW and our live vector.
        let name = unsafe { &(*font).lfFaceName };
        let len = name.iter().position(|&x| x == 0).unwrap_or(name.len());
        let family = String::from_utf16_lossy(&name[..len]);
        if !family.starts_with('@') && !family.is_empty() {
            unsafe { &mut *(context.0 as *mut Vec<String>) }.push(family);
        }
        1
    }
    let filter = LOGFONTW {
        lfCharSet: DEFAULT_CHARSET,
        ..Default::default()
    };
    let mut result = Vec::new();
    // SAFETY: The filter and callback context outlive enumeration. Release the screen DC once.
    unsafe {
        let dc = GetDC(None);
        if !dc.0.is_null() {
            EnumFontFamiliesExW(
                dc,
                &filter,
                Some(collect),
                LPARAM(&mut result as *mut _ as isize),
                0,
            );
            ReleaseDC(None, dc);
        }
    }
    result
}
