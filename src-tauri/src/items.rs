use super::*;
use std::collections::BTreeSet;

fn validate(lib: &Library, name: &str) -> Result<PathBuf> {
    if !lib.folder
        || !safe(name)
        || name
            .split('/')
            .any(|c| matches!(c, "target" | "node_modules" | "Evidence"))
    {
        return Err("Choose a file or folder inside the project.".into());
    }
    let file = lib.directory.join(name);
    let meta = file.symlink_metadata().map_err(error)?;
    if file.canonicalize().map_err(error)? != file
        || !(meta.is_dir()
            || (meta.is_file() && (lib.originals.contains_key(name) || projects::media(&file))))
    {
        return Err("This item moved or cannot be changed.".into());
    }
    for (key, text) in &lib.originals {
        if Path::new(key).starts_with(name) {
            let path = lib.directory.join(key);
            if path.canonicalize().map_err(error)? != path
                || fs::read_to_string(path).map_err(error)? != *text
            {
                return Err("Resolve the changes on disk first.".into());
            }
        }
    }
    Ok(file)
}

#[cfg(target_os = "macos")]
pub(super) fn trash(file: &Path) -> Result<()> {
    use std::{
        ffi::{c_char, CString},
        os::unix::ffi::OsStrExt,
    };
    extern "C" {
        fn yeet_trash(path: *const c_char) -> bool;
    }
    let path = CString::new(file.as_os_str().as_bytes()).map_err(error)?;
    // SAFETY: the native method consumes the valid path before returning.
    if unsafe { yeet_trash(path.as_ptr()) } {
        Ok(())
    } else {
        Err("Couldn't move the item to Trash.".into())
    }
}
#[cfg(windows)]
pub(super) fn trash(path: &Path) -> Result<()> {
    win::recycle(path)
}
#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn trash(_: &Path) -> Result<()> {
    Err("Trash is unavailable.".into())
}

fn rename(lib: &Library, src: &Path, to: &str) -> Result<()> {
    let dest = lib.directory.join(to);
    if !safe(to)
        || dest.starts_with(src) && src != dest
        || dest
            .parent()
            .is_none_or(|p| !p.is_dir() || p.canonicalize().ok().as_deref() != Some(p))
        || to
            .split('/')
            .any(|c| matches!(c, "target" | "node_modules" | "Evidence"))
        || (src.is_file() && src.extension() != dest.extension())
    {
        return Err("Choose an existing project folder and keep the file extension.".into());
    }
    if src == dest {
        return Ok(());
    }
    // Permit changing just the spelling of a name on a case-insensitive volume.
    if dest.symlink_metadata().is_ok() && dest.canonicalize().ok().as_deref() != Some(src) {
        return Err("That name is already in use.".into());
    }
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let from = CString::new(src.as_os_str().as_bytes()).map_err(error)?;
        let to = CString::new(dest.as_os_str().as_bytes()).map_err(error)?;
        // SAFETY: both paths are live for the duration of the no-replace rename.
        if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } != 0 {
            return Err(error(std::io::Error::last_os_error()));
        }
    }
    #[cfg(windows)]
    win::rename(src, &dest)?;
    #[cfg(not(any(windows, target_os = "macos")))]
    fs::rename(src, dest).map_err(error)?;
    Ok(())
}

fn apply(
    lib: &mut Library,
    paths: Vec<String>,
    to: Option<String>,
    remove: impl Fn(&Path) -> Result<()>,
) -> Result<Value> {
    let paths: BTreeSet<_> = paths.into_iter().collect();
    if paths.is_empty() || (to.is_some() && paths.len() != 1) {
        return Err("Select a single item to rename.".into());
    }
    let mut selected = vec![];
    for name in &paths {
        if Path::new(name)
            .ancestors()
            .skip(1)
            .any(|ancestor| paths.contains(&relative(ancestor)))
        {
            continue;
        }
        let file = validate(lib, name)?;
        selected.push((name, file));
    }
    let mut changed = vec![];
    for (name, file) in selected {
        if let Some(dest) = to.as_deref() {
            rename(lib, &file, dest)?;
        } else if let Err(reason) = remove(&file) {
            return Ok(json!({"changed":changed,"problem":format!("{name} — {reason}")}));
        }
        lib.checked
            .retain(|path, _| !Path::new(path).starts_with(name));
        let mut renamed = Files::new();
        for (key, value) in std::mem::take(&mut lib.originals) {
            if let Ok(rest) = Path::new(&key).strip_prefix(name) {
                if let Some(dest) = to.as_deref() {
                    let target = if rest.as_os_str().is_empty() {
                        dest.into()
                    } else {
                        relative(&Path::new(dest).join(rest))
                    };
                    renamed.insert(target, value);
                }
            } else {
                renamed.insert(key, value);
            }
        }
        lib.originals = renamed;
        lib.index.remap(name, to.as_deref());
        changed.push(name);
    }
    Ok(json!({"changed":changed}))
}

#[tauri::command]
pub async fn change_items(
    app: AppHandle,
    tab: PathBuf,
    paths: Vec<String>,
    to: Option<String>,
) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        if state.jobs.running(&tab) {
            return Err("Wait for compilation to finish.".into());
        }
        if paths
            .iter()
            .chain(to.iter())
            .any(|path| libraries.overlaps(&tab, &tab.join(path)))
        {
            return Err("Close the other tab using this item first.".into());
        }
        apply(libraries.get(&tab)?, paths, to, trash)
    })
    .await
    .map_err(error)?
}

// Only persist path edits based on the saved source. Drafts are rewritten
// separately in the editor. The per-file comparison also catches a Finder
// edit between scanning the tree and receiving the new TeX.
fn persist_references(
    lib: &mut Library,
    changes: BTreeMap<String, (String, String)>,
) -> Vec<String> {
    let mut failed = Vec::new();
    for (name, (old, new)) in changes {
        if !lib.folder
            || lib.originals.get(&name) != Some(&old)
            || save(lib, Files::from([(name.clone(), new)])).is_err()
        {
            lib.checked.remove(&name);
            failed.push(name);
        }
    }
    failed
}
#[tauri::command]
pub async fn save_references(
    app: AppHandle,
    tab: PathBuf,
    changes: BTreeMap<String, (String, String)>,
) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        Ok(persist_references(libraries.get(&tab)?, changes))
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, Library) {
        let t = tempfile::tempdir().unwrap();
        for file in [
            "main.tex",
            "d/one.tex",
            "d/a/two.tex",
            "d/a/pic.png",
            "done.tex",
        ] {
            let path = t.path().join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, file).unwrap();
        }
        let (lib, _) = project(t.path().to_owned()).unwrap();
        (t, lib)
    }
    #[test]
    fn rename_and_save_preserve_spelling_and_hierarchy() {
        let (t, mut lib) = fixture();
        for (from, to) in [
            ("d", "thư mục"),
            ("thư mục/a/two.tex", "thư mục/a/đề A.tex"),
            ("main.tex", "Main.tex"),
            ("Main.tex", "main.tex"),
        ] {
            apply(&mut lib, vec![from.into()], Some(to.into()), trash).unwrap();
        }
        assert!(lib.originals.contains_key("done.tex"));
        assert!(lib.originals.contains_key("thư mục/one.tex"));
        let key = "thư mục/a/đề A.tex";
        save(&mut lib, Files::from([(key.into(), "new text".into())])).unwrap();
        assert_eq!(fs::read_to_string(t.path().join(key)).unwrap(), "new text");
        assert!(t.path().join("thư mục/a/pic.png").is_file());
    }
    #[test]
    fn reject_overwrite_escape_links_and_changed_files() {
        let (t, mut lib) = fixture();
        #[cfg(unix)]
        std::os::unix::fs::symlink(t.path().join("main.tex"), t.path().join("link.pdf")).unwrap();
        #[cfg(unix)]
        let outside = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), t.path().join("outside")).unwrap();
        for (from, to) in [
            ("main.tex", "done.tex"),
            ("main.tex", "../oops.tex"),
            ("main.tex", "test.png"),
            ("main.tex", "missing/o.tex"),
            ("d", "d/a/sub"),
            ("main.tex", "outside/o.tex"),
            ("link.pdf", "new.pdf"),
            ("d", "target"),
            ("..", "bad"),
        ] {
            assert!(apply(&mut lib, vec![from.into()], Some(to.into()), trash).is_err());
        }
        fs::write(t.path().join("d/one.tex"), "edited externally").unwrap();
        assert!(apply(
            &mut lib,
            vec!["d".into(), "main.tex".into()],
            None,
            |_| panic!()
        )
        .is_err());
        assert_eq!(
            fs::read_to_string(t.path().join("done.tex")).unwrap(),
            "done.tex"
        );
    }
    #[test]
    fn move_between_folders_preserves_conflicts_and_updates_only_matching_sources() {
        let (t, mut lib) = fixture();
        apply(&mut lib, vec!["d/a".into()], Some("new".into()), trash).unwrap();
        apply(
            &mut lib,
            vec!["new/two.tex".into()],
            Some("d/part.tex".into()),
            trash,
        )
        .unwrap();
        assert!(t.path().join("new/pic.png").is_file());
        assert_eq!(lib.originals["d/part.tex"], "d/a/two.tex");
        let target = t.path().join("done.tex");
        fs::write(&target, "another editor").unwrap();
        let body = r"\input{d/part}\includegraphics{new/pic.png}";
        let failed = persist_references(
            &mut lib,
            BTreeMap::from([
                ("main.tex".into(), ("main.tex".into(), body.into())),
                ("done.tex".into(), ("done.tex".into(), "overwrite".into())),
                ("d/part.tex".into(), ("outdated".into(), "obsolete".into())),
            ]),
        );
        assert_eq!(failed, vec!["d/part.tex", "done.tex"]);
        assert_eq!(fs::read_to_string(t.path().join("main.tex")).unwrap(), body);
        assert_eq!(fs::read_to_string(target).unwrap(), "another editor");
        assert_eq!(
            fs::read_to_string(t.path().join("d/part.tex")).unwrap(),
            "d/a/two.tex"
        );
        assert_eq!(versions::next(&mut lib, false).unwrap()["file"], "done.tex");
    }

    #[test]
    fn trash_compacts_parent_and_reports_partial_failure() {
        let (t, mut lib) = fixture();
        let result = apply(
            &mut lib,
            vec!["d".into(), "d/one.tex".into(), "done.tex".into()],
            None,
            |file| {
                if file.ends_with("d") {
                    fs::rename(file, t.path().join("test-trash")).map_err(error)
                } else {
                    Err("unavailable".into())
                }
            },
        )
        .unwrap();
        assert_eq!(result["changed"], json!(["d"]));
        assert!(result["problem"].is_string());
        assert_eq!(lib.originals.len(), 2);
        assert!(lib.originals.contains_key("done.tex"));
    }
}
