// Check metadata while the editor is visible. Read a source only when it
// changes, and always compare its contents again before accepting a choice.
use crate::{error, Library, Result, State};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, PartialEq)]
pub struct Stamp(u64, u64, i64, i64, i64, i64);

fn stamp(path: &Path) -> Option<Stamp> {
    let m = path.symlink_metadata().ok()?;
    if !m.is_file() || m.len() > 24_000_000 {
        return None;
    }
    #[cfg(windows)]
    {
        let (volume, index) = crate::identity(path, &m).ok()?;
        let (time, len) = crate::attributes(&m);
        Some(Stamp(index, volume, time, len, 0, 0))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(Stamp(
            m.ino(),
            m.len(),
            m.mtime(),
            m.mtime_nsec(),
            m.ctime(),
            m.ctime_nsec(),
        ))
    }
}

fn read(path: &Path, version: Stamp) -> Option<String> {
    if path.canonicalize().ok()? != path {
        return None;
    }
    let text = fs::read_to_string(path).ok()?;
    // A save from another app may replace the file in the middle of a read.
    (stamp(path)? == version).then_some(text)
}

pub fn next(lib: &mut Library, saving: bool) -> Option<Value> {
    for (name, original) in &lib.originals {
        let path = lib.directory.join(name);
        let Some(version) = stamp(&path) else {
            continue;
        };
        if !saving && lib.checked.get(name) == Some(&version) {
            continue;
        }
        let Some(text) = read(&path, version) else {
            continue;
        };
        if text != *original {
            return Some(json!({"file": name, "disk": text}));
        }
        lib.checked.insert(name.clone(), version);
    }
    None
}

fn acknowledge(
    lib: &mut Library,
    name: &str,
    expected: String,
    defer: bool,
) -> Result<Option<Value>> {
    let original = lib
        .originals
        .get_mut(name)
        .ok_or("This file is no longer open.")?;
    let path = lib.directory.join(name);
    let version =
        stamp(&path).ok_or("The file moved or is unavailable. Your edits are still in Yeet.")?;
    let text =
        read(&path, version).ok_or("Could not verify the file. Your edits are still in Yeet.")?;
    if text != expected {
        return Ok(Some(json!({"file": name, "disk": text})));
    }
    // Both choices use the reviewed disk version for the next guarded save.
    // Deferring only silences this exact revision until another change or Save.
    if !defer {
        *original = expected;
    }
    lib.checked.insert(name.to_owned(), version);
    Ok(None)
}

#[tauri::command]
pub async fn disk_change(app: AppHandle, tab: PathBuf) -> Result<Option<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        let lib = libraries.get(&tab).ok()?;
        if lib.index.changed(&tab, lib.folder) {
            return Some(json!({"tree":true}));
        }
        next(lib, false)
    })
    .await
    .map_err(error)
}

#[tauri::command]
pub async fn review_version(
    app: AppHandle,
    tab: PathBuf,
    file: String,
    disk: String,
    defer: bool,
) -> Result<Option<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        acknowledge(libraries.get(&tab)?, &file, disk, defer)
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{project, save, Files};

    #[test]
    fn external_replace_and_keep_yeet_only_writes_on_save() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("bản thảo.tex");
        fs::write(&file, "before").unwrap();
        let (mut lib, _) = project(file.clone()).unwrap();
        assert_eq!(next(&mut lib, false), None);
        // A different editor saves via rename, preserving the file length.
        let replacement = temp.path().join("new");
        fs::write(&replacement, "change").unwrap();
        fs::rename(&replacement, &file).unwrap();
        let name = "bản thảo.tex";
        assert_eq!(
            next(&mut lib, false).unwrap(),
            json!({"file":name,"disk":"change"})
        );
        assert_eq!(
            acknowledge(&mut lib, name, "change".into(), false).unwrap(),
            None
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "change");
        assert_eq!(next(&mut lib, true), None);
        save(&mut lib, Files::from([(name.into(), "before".into())])).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "before");
        assert_eq!(next(&mut lib, false), None);
        fs::write(&file, "before").unwrap();
        assert_eq!(next(&mut lib, false), None);
    }

    #[test]
    fn cancellation_does_not_authorize_overwriting_or_block_other_sources() {
        let temp = tempfile::tempdir().unwrap();
        fs::create_dir(temp.path().join("chapters")).unwrap();
        let name = "chapters/a.tex";
        let chapter = temp.path().join(name);
        let bib = temp.path().join("refs.bib");
        fs::write(&chapter, "a").unwrap();
        fs::write(&bib, "b").unwrap();
        let (mut lib, _) = project(temp.path().to_owned()).unwrap();
        fs::write(&chapter, "from disk").unwrap();
        fs::write(&bib, "refs").unwrap();
        acknowledge(&mut lib, name, "from disk".into(), true).unwrap();
        assert_eq!(next(&mut lib, false).unwrap()["file"], "refs.bib");
        acknowledge(&mut lib, "refs.bib", "refs".into(), false).unwrap();
        assert_eq!(next(&mut lib, false), None);
        assert_eq!(next(&mut lib, true).unwrap()["file"], name);
        assert!(save(&mut lib, Files::from([(name.into(), "yeet".into())])).is_err());
        assert_eq!(fs::read_to_string(&chapter).unwrap(), "from disk");
        fs::write(&chapter, "new external change").unwrap();
        assert_eq!(
            next(&mut lib, false).unwrap()["disk"],
            "new external change"
        );
    }

    #[test]
    fn a_later_save_requires_a_new_decision() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("main.tex");
        fs::write(&path, "initial").unwrap();
        let (mut lib, _) = project(path.clone()).unwrap();
        fs::write(&path, "external").unwrap();
        let first = next(&mut lib, false).unwrap();
        fs::write(&path, "newest").unwrap();
        let change = acknowledge(
            &mut lib,
            "main.tex",
            first["disk"].as_str().unwrap().into(),
            false,
        )
        .unwrap();
        assert_eq!(change.unwrap()["disk"], "newest");
        assert_eq!(lib.originals["main.tex"], "initial");
        acknowledge(&mut lib, "main.tex", "newest".into(), false).unwrap();
        assert_eq!(lib.originals["main.tex"], "newest");
        assert_eq!(next(&mut lib, false), None);
        fs::remove_file(&path).unwrap();
        let other = temp.path().join("other.tex");
        fs::write(&other, "outside").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&other, &path).unwrap();
        assert!(next(&mut lib, true).is_none());
        assert!(acknowledge(&mut lib, "main.tex", "outside".into(), false).is_err());
        assert!(acknowledge(&mut lib, "../other.tex", "outside".into(), false).is_err());
    }
}
