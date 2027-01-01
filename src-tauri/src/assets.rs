use super::{error, Result};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Write},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

// TeX can construct filenames at runtime. Preserve the project tree, but give
// the compiler a private copy-on-write file, never a link into the project.
pub(super) fn stage(origin: &Path, dest: &Path, stop: &AtomicBool) -> Result<()> {
    if stop.load(Ordering::Acquire) {
        return Err("Compilation stopped.".into());
    }
    #[cfg(windows)]
    let file = {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        let f = OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(origin)
            .map_err(error)?;
        if crate::win::reparse(&f.metadata().map_err(error)?) {
            return Err("Expected a regular project file.".into());
        }
        f
    };
    #[cfg(unix)]
    use std::os::unix::{fs::OpenOptionsExt, io::AsRawFd};
    #[cfg(unix)]
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(origin)
        .map_err(error)?;
    let meta = file.metadata().map_err(error)?;
    if !meta.is_file() {
        return Err("Expected a regular project file.".into());
    }
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let path = CString::new(dest.as_os_str().as_bytes()).map_err(error)?;
        // The open file and NUL-terminated absolute destination outlive the call.
        if unsafe { libc::fclonefileat(file.as_raw_fd(), libc::AT_FDCWD, path.as_ptr(), 0) } == 0 {
            return Ok(());
        }
    }
    // External drives and other filesystems may not support cloning.
    copy_to_temp(file, dest, meta.len(), stop)
}

fn copy_to_temp(mut file: File, dest: &Path, length: u64, stop: &AtomicBool) -> Result<()> {
    let mut out = File::create_new(dest).map_err(error)?;
    #[cfg(windows)]
    let available = crate::win::free_space(dest.parent().ok_or("Missing directory")?)?;
    #[cfg(unix)]
    let available = {
        use std::os::unix::io::AsRawFd;
        let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
        // fstatvfs initializes the structure on success. Check the temporary
        // volume, which may differ from the one holding the selected folder.
        if unsafe { libc::fstatvfs(out.as_raw_fd(), stats.as_mut_ptr()) } != 0 {
            return Err(error(std::io::Error::last_os_error()));
        }
        let stats = unsafe { stats.assume_init() };
        u64::from(stats.f_bavail).saturating_mul(stats.f_frsize)
    };
    if length > available.saturating_sub(256 * 1024 * 1024) {
        return Err("Not enough temporary disk space. Free some space and compile again.".into());
    }
    let mut remaining = length;
    let mut buffer = vec![0; 256 * 1024];
    while remaining > 0 {
        if stop.load(Ordering::Acquire) {
            return Err("Compilation stopped.".into());
        }
        let n = remaining.min(buffer.len() as u64) as usize;
        file.read_exact(&mut buffer[..n]).map_err(error)?;
        out.write_all(&buffer[..n]).map_err(error)?;
        remaining -= n as u64;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn staged_inputs_are_private_and_cancellable() {
        let tmp = tempfile::tempdir().unwrap();
        let original = tmp.path().join("data.csv");
        let staged = tmp.path().join("copy.csv");
        fs::write(&original, "original").unwrap();
        let stop = AtomicBool::new(false);
        stage(&original, &staged, &stop).unwrap();
        assert_eq!(fs::read(&staged).unwrap(), b"original");
        fs::write(&staged, "changed").unwrap();
        assert_eq!(fs::read(&original).unwrap(), b"original");

        let other = tmp.path().join("other.csv");
        #[cfg(unix)]
        {
            let link = tmp.path().join("link.csv");
            std::os::unix::fs::symlink(&original, &link).unwrap();
            assert!(stage(&link, &other, &stop).is_err());
        }
        stop.store(true, Ordering::Release);
        assert_eq!(
            stage(&original, &other, &stop).unwrap_err(),
            "Compilation stopped."
        );
        assert!(!other.exists());
    }

    #[test]
    fn cross_volume_copy_uses_available_space_and_never_overwrites_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("plot.pdf");
        let dest = tmp.path().join("copy.pdf");
        let bytes = vec![7; 300_001];
        fs::write(&source, &bytes).unwrap();
        let copy = |path: &Path, length| {
            copy_to_temp(
                File::open(&source).unwrap(),
                path,
                length,
                &AtomicBool::new(false),
            )
        };
        copy(&dest, bytes.len() as u64).unwrap();
        assert!(copy(&dest, 1).is_err());
        assert_eq!(fs::read(&dest).unwrap(), bytes);
        assert!(copy(&tmp.path().join("too-big"), u64::MAX)
            .unwrap_err()
            .contains("disk space"));
    }
}
