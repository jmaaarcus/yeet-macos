// Directory timestamps are the cheap path. Enumerate the tree only after a
// change. Keep the old saved text on rename so external edits are still reviewed.
use super::*;
#[cfg(windows)]
use crate::win::open as open_handle;
#[cfg(target_os = "macos")]
use std::os::unix::fs::MetadataExt;
use std::time::SystemTime;
#[cfg(unix)]
fn open_handle(path: &Path) -> std::io::Result<fs::File> {
    fs::File::open(path)
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    Dir,
    Source,
    Media,
    Input,
}
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Identity(Kind, u64, u64, Option<SystemTime>);
#[derive(Clone, Copy, PartialEq)]
struct Entry {
    id: Identity,
    modified: (i64, i64),
}
impl Entry {
    fn read(path: &Path) -> Result<Self> {
        let m = path.symlink_metadata().map_err(error)?;
        let kind = if m.is_dir() {
            Kind::Dir
        } else if !m.is_file() {
            return Err("The item moved.".into());
        } else if source(path) {
            Kind::Source
        } else if projects::media(path) {
            Kind::Media
        } else {
            Kind::Input
        };
        let (dev, ino) = identity(path, &m)?;
        Ok(Self {
            id: Identity(kind, dev, ino, m.created().ok()),
            modified: attributes(&m),
        })
    }
}

#[derive(Default)]
pub struct Index {
    entries: BTreeMap<String, Entry>,
    root: Option<fs::File>,
}
impl Index {
    pub fn read(tab: &Path, folder: bool) -> Result<(Self, Vec<PathBuf>)> {
        let mut paths = vec![];
        let mut index = Self {
            root: Some(open_handle(tab).map_err(error)?),
            ..Self::default()
        };
        let dir = if folder {
            tab
        } else {
            tab.parent().ok_or("Missing folder")?
        };
        if folder {
            walk(dir, dir, &mut paths, &mut 5000, &mut |path| {
                let key = relative(path.strip_prefix(dir).map_err(error)?);
                index.entries.insert(key, Entry::read(path)?);
                Ok(())
            })?;
        } else {
            paths.push(tab.strip_prefix(dir).map_err(error)?.to_owned());
        }
        for file in &paths {
            index
                .entries
                .insert(relative(file), Entry::read(&dir.join(file))?);
        }
        Ok((index, paths))
    }
    pub fn track(&mut self, dir: &Path, name: &str) {
        let path = dir.join(name);
        if let Ok(entry) = Entry::read(&path) {
            if !self.entries.contains_key("") {
                self.root = open_handle(&path).ok();
            }
            self.entries.insert(name.to_owned(), entry);
        }
    }
    pub fn remap(&mut self, from: &str, to: Option<&str>) {
        self.entries = std::mem::take(&mut self.entries)
            .into_iter()
            .filter_map(|(name, data)| {
                let key = if name == from
                    || name.strip_prefix(from).is_some_and(|s| s.starts_with('/'))
                {
                    format!("{}{}", to?, &name[from.len()..])
                } else {
                    name
                };
                Some((key, data))
            })
            .collect();
    }
    pub fn changed(&mut self, tab: &Path, folder: bool) -> bool {
        if !folder {
            // Text replacements on the same path use the normal conflict dialog.
            let Some(name) = tab.file_name().and_then(|n| n.to_str()) else {
                return false;
            };
            let Ok(now) = Entry::read(tab) else {
                return true;
            };
            if self.entries.get(name) != Some(&now) {
                self.root = open_handle(tab).ok();
                self.entries.insert(name.into(), now);
            }
            return self.current_path().is_some_and(|p| p != tab);
        }
        if self.current_path().is_some_and(|p| p != tab) {
            return true;
        }
        self.entries.iter().any(|(path, entry)| {
            matches!(entry.id.0, Kind::Dir | Kind::Media)
                && Entry::read(&tab.join(path)).ok().as_ref() != Some(entry)
        })
    }
    #[cfg(target_os = "macos")]
    fn current_path(&self) -> Option<PathBuf> {
        use std::os::{fd::AsRawFd, unix::ffi::OsStrExt};
        let mut data = [0u8; libc::PATH_MAX as usize];
        let file = self.root.as_ref()?;
        // SAFETY: F_GETPATH writes at most PATH_MAX bytes to this live buffer.
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, data.as_mut_ptr()) } < 0 {
            return None;
        }
        let n = data.iter().position(|v| *v == 0)?;
        let path = PathBuf::from(std::ffi::OsStr::from_bytes(&data[..n]));
        let m = path.symlink_metadata().ok()?;
        let prior = file.metadata().ok()?;
        (m.dev() == prior.dev() && m.ino() == prior.ino() && path.canonicalize().ok()? == path)
            .then_some(path)
    }
    #[cfg(windows)]
    fn current_path(&self) -> Option<PathBuf> {
        win::current(self.root.as_ref()?)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    fn current_path(&self) -> Option<PathBuf> {
        None
    }

    fn moves(&self, after: &Self) -> BTreeMap<String, String> {
        let mut new = BTreeMap::new();
        for (name, entry) in &after.entries {
            if !self.entries.contains_key(name) {
                // Do not guess which of several hard links was moved.
                new.entry(entry.id)
                    .and_modify(|v| *v = None)
                    .or_insert(Some(name.clone()));
            }
        }
        let mut result = BTreeMap::new();
        for (name, entry) in &self.entries {
            if after
                .entries
                .get(name)
                .is_some_and(|e| e.id.0 == entry.id.0)
            {
                continue;
            }
            let target = new.remove(&entry.id).flatten().unwrap_or_default();
            result.insert(name.clone(), target);
        }
        result
    }
}

fn sync(lib: &mut Library, tab: &Path) -> Result<Value> {
    let (index, _) = Index::read(tab, lib.folder)?;
    let dir = if lib.folder {
        tab
    } else {
        tab.parent().ok_or("Missing parent")?
    };
    let paths = lib.index.moves(&index);
    let mut media = vec![];
    let mut inputs = vec![];
    let mut refreshed = vec![];
    let mut added = Files::new();
    let mut size = 0;
    let moved: BTreeMap<_, _> = paths
        .iter()
        .filter_map(|(k, v)| (!v.is_empty()).then_some((v, k)))
        .collect();
    for (name, entry) in &index.entries {
        let old = moved.get(name).copied().unwrap_or(name);
        match entry.id.0 {
            Kind::Source => {
                if let Some(text) = lib.originals.get(old) {
                    size += text.len() as u64;
                } else {
                    let path = dir.join(name);
                    size += path.symlink_metadata().map_err(error)?.len();
                    if size > 24_000_000 || path.canonicalize().map_err(error)? != path {
                        return Err("Check the new file size and location.".into());
                    }
                    let text = fs::read_to_string(&path).map_err(error)?;
                    if Entry::read(&path)? != *entry {
                        return Err("Source changed during refresh.".into());
                    }
                    added.insert(name.clone(), text);
                }
            }
            Kind::Media => {
                media.push(name);
                if lib.index.entries.get(old) != Some(entry) {
                    refreshed.push(name)
                }
            }
            Kind::Input => inputs.push(name),
            Kind::Dir => {}
        }
    }
    if size > 24_000_000 {
        return Err("Project sources exceed 24 MB.".into());
    }
    let result = json!({"paths":paths,"added":added,"media":media,"inputs":inputs,"refreshed":refreshed,
        "tab":tab,"path":dir,"folder":dir.file_name().unwrap_or_default().to_string_lossy()});
    lib.checked.retain(|path, _| !paths.contains_key(path));
    let originals = std::mem::take(&mut lib.originals);
    lib.originals = originals
        .into_iter()
        .filter_map(|(key, value)| {
            let key = paths.get(&key).cloned().unwrap_or(key);
            (!key.is_empty()).then_some((key, value))
        })
        .collect();
    lib.originals.extend(added);
    lib.directory = dir.to_owned();
    lib.index = index;
    Ok(result)
}

#[tauri::command]
pub async fn sync_tree(app: AppHandle, tab: PathBuf) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libs = state.libraries.lock().unwrap();
        let lib = libs.get(&tab)?;
        let folder = lib.folder;
        let dest = lib.index.current_path().unwrap_or_else(|| tab.clone());
        if dest.components().any(|c| {
            c.as_os_str().to_string_lossy().starts_with(".Trash")
                || c.as_os_str().eq_ignore_ascii_case("$Recycle.Bin")
        }) || (!folder && !source(&dest))
            || matches!(dest.symlink_metadata(),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
        {
            return Ok(json!({"missing":true}));
        }
        if dest.canonicalize().map_err(error)? != dest || dest.is_dir() != folder {
            return Err("The project path has been replaced.".into());
        }
        if dest != tab && libs.get(&dest).is_ok() {
            return Err("This location is already open.".into());
        }
        let change = sync(libs.get(&tab)?, &dest)?;
        if dest != tab {
            libs.relocate(&tab, &dest)?;
            if folder {
                let _ = projects::relocated(&app, &tab, &dest);
            }
        }
        Ok(change)
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finder_moves_sources_media_and_folders_and_reconciles_the_saved_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        fs::create_dir_all(dir.join("old/nested")).unwrap();
        fs::write(dir.join("old/nested/part.tex"), "saved").unwrap();
        fs::write(dir.join("old/pic.png"), "pic").unwrap();
        fs::write(dir.join("main.tex"), "main").unwrap();
        let (mut lib, _) = project(dir.clone()).unwrap();
        assert!(!lib.index.changed(&dir, true));
        fs::rename(dir.join("old"), dir.join("hình")).unwrap();
        fs::rename(dir.join("hình/nested/part.tex"), dir.join("hình/name.tex")).unwrap();
        fs::write(dir.join("hình/name.tex"), "outside edit").unwrap();
        fs::create_dir_all(dir.join("added")).unwrap();
        fs::write(dir.join("added/new.tex"), "new").unwrap();
        fs::write(dir.join("added/new.pdf"), "%PDF-1").unwrap();
        assert!(lib.index.changed(&dir, true));
        let delta = sync(&mut lib, &dir).unwrap();
        assert_eq!(delta["paths"]["old"], "hình");
        assert_eq!(delta["paths"]["old/nested/part.tex"], "hình/name.tex");
        assert_eq!(delta["paths"]["old/pic.png"], "hình/pic.png");
        assert_eq!(delta["added"], json!({"added/new.tex":"new"}));
        assert_eq!(lib.originals["hình/name.tex"], "saved");
        assert_eq!(
            versions::next(&mut lib, false).unwrap(),
            json!({"file":"hình/name.tex","disk":"outside edit"})
        );
        assert!(!lib.index.changed(&dir, true));
        fs::remove_dir_all(dir.join("hình")).unwrap();
        fs::remove_file(dir.join("added/new.pdf")).unwrap();
        assert!(lib.index.changed(&dir, true));
        let delta = sync(&mut lib, &dir).unwrap();
        assert_eq!(delta["paths"]["hình/name.tex"], "");
        assert_eq!(delta["media"], json!([]));
        assert!(versions::next(&mut lib, false).is_none());
        save(
            &mut lib,
            Files::from([("added/new.tex".into(), "after".into())]),
        )
        .unwrap();
        fs::rename(dir.join("added/new.tex"), dir.join("part 1.tex")).unwrap();
        assert_eq!(
            sync(&mut lib, &dir).unwrap()["paths"]["added/new.tex"],
            "part 1.tex"
        );
        assert_eq!(lib.originals["part 1.tex"], "after");
    }
    #[test]
    fn atomic_save_does_not_rename_and_symlinks_are_ignored() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let path = dir.join("main.tex");
        fs::write(&path, "saved").unwrap();
        let (mut lib, _) = project(dir.clone()).unwrap();
        atomic(&path, b"changed", Some("saved")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&path, dir.join("link.tex")).unwrap();
        let delta = sync(&mut lib, &dir).unwrap();
        assert_eq!(delta["paths"], json!({}));
        assert_eq!(delta["added"], json!({}));
        assert_eq!(versions::next(&mut lib, false).unwrap()["disk"], "changed");
        fs::remove_file(path).unwrap();
        let delta = sync(&mut lib, &dir).unwrap();
        assert_eq!(delta["paths"]["main.tex"], "");
        assert!(lib.originals.is_empty());
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn root_and_standalone_renames_follow_the_open_file_handle() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let old = dir.join("notes");
        let new = dir.join("renamed");
        fs::create_dir(&old).unwrap();
        fs::write(old.join("source.tex"), "saved").unwrap();
        let (mut lib, _) = project(old.clone()).unwrap();
        fs::rename(&old, &new).unwrap();
        assert!(lib.index.changed(&old, true));
        assert_eq!(lib.index.current_path().unwrap(), new);
        assert_eq!(sync(&mut lib, &new).unwrap()["folder"], "renamed");
        assert_eq!(lib.directory, new);
        let src = new.join("source.tex");
        let file = new.join("example.tex");
        let (mut lib, _) = project(src.clone()).unwrap();
        fs::rename(&src, &file).unwrap();
        assert!(lib.index.changed(&src, false));
        assert_eq!(lib.index.current_path().unwrap(), file);
        assert_eq!(
            sync(&mut lib, &file).unwrap()["paths"]["source.tex"],
            "example.tex"
        );
    }
}
