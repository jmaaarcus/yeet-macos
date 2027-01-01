use super::*;
use std::collections::BTreeSet;

fn location(app: &AppHandle) -> Result<PathBuf> {
    let directory = app.path().app_data_dir().map_err(error)?;
    fs::create_dir_all(&directory).map_err(error)?;
    Ok(directory.join("open-projects.json"))
}

// Only the native registry can authorize a session entry. Neither Recents
// (limited to 15 folders) nor crash-recovery text is a list of open tabs.
fn snapshot(
    libraries: &mut projects::Libraries,
    tabs: Vec<PathBuf>,
    selected: Option<PathBuf>,
) -> Result<Value> {
    let mut entries = Vec::new();
    for path in tabs {
        let folder = libraries.get(&path)?.folder;
        entries.push(json!({"path": path, "folder": folder}));
    }
    Ok(json!({"tabs": entries, "selected": selected}))
}

#[tauri::command]
pub fn save_session(app: AppHandle, tabs: Vec<PathBuf>, selected: Option<PathBuf>) -> Result<()> {
    let session = snapshot(
        &mut app.state::<State>().libraries.lock().unwrap(),
        tabs,
        selected,
    )?;
    atomic(
        &location(&app)?,
        &serde_json::to_vec(&session).map_err(error)?,
        None,
    )
}

fn reopen(entry: &Value) -> Option<(Library, Value)> {
    let path = PathBuf::from(entry["path"].as_str()?);
    let folder = entry["folder"].as_bool()?;
    // A moved folder must not silently redirect the app through a new symlink.
    if path.canonicalize().ok()? != path
        || (folder && !path.is_dir())
        || (!folder && (!path.is_file() || !source(&path)))
    {
        return None;
    }
    project(path).ok()
}

fn restore(libraries: &mut projects::Libraries, session: &Value) -> Result<Value> {
    let tabs = session["tabs"].as_array().ok_or("Invalid tab session.")?;
    let mut seen = BTreeSet::new();
    let mut restored = Vec::new();
    let mut skipped = 0;
    let mut position = 0;
    for entry in tabs {
        if !seen.insert(entry["path"].as_str()) {
            continue;
        }
        if entry["path"] == session["selected"] {
            position = restored.len();
        }
        if let Some((lib, value)) = reopen(entry) {
            // Restoring doesn't promote a folder in Recents.
            restored.push(libraries.insert(lib, value));
        } else if !(entry["folder"] == true
            && entry["path"]
                .as_str()
                .is_some_and(|s| projects::missing_folder(Path::new(s))))
        {
            skipped += 1;
        }
    }
    let selected = if session["selected"].is_null() {
        None // Home with a visible strip
    } else {
        restored
            .get(position)
            .or(restored.last())
            .map(|v| &v["tab"])
    };
    Ok(json!({"projects": restored, "selected": selected, "skipped": skipped}))
}

#[tauri::command]
pub async fn restore_session(app: AppHandle) -> Result<Option<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = match fs::read(location(&app)?) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(error(e)),
        };
        let session: Value = serde_json::from_slice(&data).map_err(error)?;
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        restore(&mut libraries, &session).map(Some)
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_deleted_folders_but_still_reports_an_unavailable_volume() {
        let temp = tempfile::tempdir().unwrap();
        let gone = temp.path().canonicalize().unwrap().join("gone");
        let session = json!({"tabs": [
            {"path": gone, "folder": true},
            {"path": "/Volumes/yeet-test-offline/notes", "folder": true}
        ], "selected": gone});
        let out = restore(&mut projects::Libraries::default(), &session).unwrap();
        assert_eq!(out["skipped"], 1);
        assert_eq!(out["projects"], json!([]));
    }

    #[test]
    fn retains_order_files_selection_and_home_beyond_recents() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let mut libs = projects::Libraries::default();
        let mut keys = Vec::new();
        for i in 0..18 {
            let dir = root.join(format!("Folder {i}"));
            fs::create_dir(&dir).unwrap();
            let file = dir.join("main.tex");
            fs::write(&file, "before").unwrap();
            let key = if i == 4 { file } else { dir };
            let (lib, value) = project(key.clone()).unwrap();
            libs.insert(lib, value);
            keys.push(key);
        }
        assert!(snapshot(&mut libs, vec![root.clone()], None).is_err());
        let mut state = snapshot(&mut libs, keys.clone(), Some(keys[4].clone())).unwrap();
        fs::write(&keys[4], "after").unwrap();
        let mut other = projects::Libraries::default();
        let out = restore(&mut other, &state).unwrap();
        assert_eq!(out["selected"], json!(keys[4]));
        assert_eq!(out["projects"][4]["files"]["main.tex"], "after");
        assert_eq!(out["projects"].as_array().unwrap().len(), 18);
        for (index, key) in keys.iter().enumerate() {
            assert_eq!(out["projects"][index]["tab"], json!(key));
        }
        assert!(!other.get(&keys[4]).unwrap().folder);
        fs::remove_file(&keys[4]).unwrap();
        let out = restore(&mut projects::Libraries::default(), &state).unwrap();
        assert_eq!(out["skipped"], 1);
        assert_eq!(out["selected"], json!(keys[5]));
        state["selected"] = Value::Null;
        let out = restore(&mut projects::Libraries::default(), &state).unwrap();
        assert!(out["selected"].is_null());
        assert_eq!(out["projects"].as_array().unwrap().len(), 17);
    }
}
