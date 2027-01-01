// Only the final PDF leaves the isolated TeX build directory.
use super::*;
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;

#[derive(PartialEq)]
struct Revision(u64, u64, i64, i64);
fn revision(path: &Path) -> Result<Option<Revision>> {
    match path.symlink_metadata() {
        #[cfg(windows)]
        Ok(m) if m.is_file() => {
            let (dev, ino) = identity(path, &m)?;
            let (time, len) = attributes(&m);
            Ok(Some(Revision(dev, ino, time, len)))
        }
        #[cfg(unix)]
        Ok(m) if m.is_file() => Ok(Some(Revision(m.dev(), m.ino(), m.ctime(), m.ctime_nsec()))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err("The output is not a regular file.".into()),
    }
}

// Use a string for inode and subsecond timestamps: JavaScript numbers round
// large integers. A changed file must invalidate even an inactive preview.
pub fn stamp(path: &Path) -> Option<String> {
    let Revision(dev, ino, seconds, nanos) = revision(path).ok()??;
    Some(format!("{dev}:{ino}:{seconds}:{nanos}"))
}

pub struct Output {
    name: String,
    source: PathBuf,
    original: Option<Revision>,
    previous: Option<Revision>,
    draft: bool,
}
impl Output {
    pub fn prepare(lib: &Library, root: &str, dirty: bool) -> Result<Self> {
        if !safe(root) || extension(Path::new(root)) != "tex" || !lib.originals.contains_key(root) {
            return Err("Reopen the source before saving a PDF.".into());
        }
        let source = lib.directory.join(root);
        let original = revision(&source)?;
        if original.is_none() || source.canonicalize().map_err(error)? != source {
            return Err("The source moved.".into());
        }
        let previous = revision(&source.with_extension("pdf"))?;
        let draft = dirty
            || lib.originals.iter().any(|(name, body)| {
                let path = lib.directory.join(name);
                path.canonicalize().as_ref().ok() != Some(&path)
                    || fs::read(path).ok().as_deref() != Some(body.as_bytes())
            });
        Ok(Self {
            name: relative(&Path::new(root).with_extension("pdf")),
            source,
            original,
            previous,
            draft,
        })
    }
    pub fn write(self, bytes: &[u8]) -> Result<String> {
        if !bytes.starts_with(b"%PDF-") {
            return Err("Invalid PDF.".into());
        }
        let dest = self.source.with_extension("pdf");
        if self.source.canonicalize().map_err(error)? != self.source
            || revision(&self.source)? != self.original
        {
            return Err("The source changed during compilation.".into());
        }
        let mut temp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("Missing folder")?)
            .map_err(error)?;
        temp.write_all(bytes).map_err(error)?;
        // Never let an unsaved solution be published against the older, saved questions.
        #[cfg(target_os = "macos")]
        if self.draft {
            use std::os::fd::AsRawFd;
            // SAFETY: the open descriptor, nul-terminated attribute and one byte value live throughout this call.
            if unsafe {
                libc::fsetxattr(
                    temp.as_file().as_raw_fd(),
                    c"app.yeet.unsaved".as_ptr(),
                    b"1".as_ptr().cast(),
                    1,
                    0,
                    0,
                )
            } != 0
            {
                return Err(error(std::io::Error::last_os_error()));
            }
        }
        temp.as_file().sync_all().map_err(error)?;
        if self.previous.is_none() {
            temp.persist_noclobber(dest).map_err(error)?;
        } else {
            let permissions = dest.symlink_metadata().map_err(error)?.permissions();
            if permissions.readonly() || revision(&dest)? != self.previous {
                return Err("The PDF is read-only or changed during compilation.".into());
            }
            temp.as_file().set_permissions(permissions).map_err(error)?;
            temp.persist(dest).map_err(error)?;
        }
        Ok(self.name)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn beside_source_only_and_no_clobber_on_race() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("chương");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("đề A.tex"), "one").unwrap();
        let (lib, _) = project(t.path().to_owned()).unwrap();
        let prepare = || Output::prepare(&lib, "chương/đề A.tex", false).unwrap();
        let path = dir.join("đề A.pdf");
        assert_eq!(prepare().write(b"%PDF-one").unwrap(), "chương/đề A.pdf");
        prepare().write(b"%PDF-two").unwrap();
        let pending = prepare();
        fs::write(&path, "external").unwrap();
        assert!(pending.write(b"%PDF-three").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external");
        fs::remove_file(&path).unwrap();
        #[cfg(unix)]
        {
            let pending = prepare();
            std::os::unix::fs::symlink(dir.join("đề A.tex"), &path).unwrap();
            assert!(pending.write(b"%PDF-four").is_err());
            assert!(Output::prepare(&lib, "chương/đề A.tex", false).is_err());
            assert!(Output::prepare(&lib, "../oops.tex", false).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), "one");
        }
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn unsaved_snapshot_excluded_until_saved_compile() {
        use std::os::fd::AsRawFd;
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("test.tex");
        fs::write(&path, "one").unwrap();
        let (lib, _) = project(path.clone()).unwrap();
        for draft in [true, false] {
            Output::prepare(&lib, "test.tex", draft)
                .unwrap()
                .write(b"%PDF-test")
                .unwrap();
            let f = fs::File::open(path.with_extension("pdf")).unwrap();
            assert_eq!(
                unsafe {
                    libc::fgetxattr(
                        f.as_raw_fd(),
                        c"app.yeet.unsaved".as_ptr(),
                        std::ptr::null_mut(),
                        0,
                        0,
                        0,
                    )
                } >= 0,
                draft
            );
        }
    }
}
