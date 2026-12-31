use super::*;

fn history(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(error)?
        .join("recent.json"))
}
fn recent(file: &Path) -> Vec<Value> {
    fs::read(file)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or_default()
}
#[tauri::command]
pub fn recent_projects(app: AppHandle) -> Result<Vec<Value>> {
    Ok(recent(&history(&app)?))
}
fn record(file: &Path, path: &Path) -> Result<()> {
    let mut entries = recent(file);
    let id = path.to_str().ok_or("Invalid folder name")?;
    entries.retain(|entry| entry["id"] != id);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(error)?
        .as_millis() as u64;
    entries.insert(0,json!({"id":id,"directory":id,"title":path.file_name().unwrap_or_default().to_string_lossy(),"stamp":stamp}));
    entries.truncate(15);
    fs::create_dir_all(file.parent().ok_or("Missing history directory")?).map_err(error)?;
    atomic(file, &serde_json::to_vec(&entries).map_err(error)?, None)
}
pub fn previous(app: &AppHandle, id: &str) -> Result<PathBuf> {
    let path = PathBuf::from(id);
    if !recent_projects(app.clone())?.iter().any(|v| v["id"] == id)
        || path.canonicalize().ok().as_ref() != Some(&path)
        || !path.is_dir()
    {
        return Err("This project moved. Locate it with Open Folder.".into());
    }
    Ok(path)
}
pub fn mount(app: &AppHandle, lib: Library, project: Value) -> Value {
    if lib.folder {
        // Failure to persist recents must never prevent access to a chosen folder.
        let _ = history(app).and_then(|file| record(&file, &lib.directory));
    }
    *app.state::<State>().library.lock().unwrap() = lib;
    project
}
#[tauri::command]
pub async fn pick_destination(app: AppHandle) -> Result<Option<PathBuf>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let dir = picked
            .into_path()
            .map_err(error)?
            .canonicalize()
            .map_err(error)?;
        *app.state::<State>().destination.lock().unwrap() = Some(dir.clone());
        Ok(Some(dir))
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub fn clear_destination(state: tauri::State<'_, State>, destination: PathBuf) {
    let mut dir = state.destination.lock().unwrap();
    if dir.as_ref() == Some(&destination) {
        *dir = None;
    }
}
pub fn media(file: &Path) -> bool {
    matches!(
        extension(file).as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "svg"
            | "avif"
            | "bmp"
            | "tif"
            | "tiff"
            | "pdf"
            | "eps"
    )
}
fn new_project(parent: &Path, name: &str, files: Files) -> Result<(Library, Value)> {
    let name = name.trim();
    if name.is_empty()
        || name.starts_with('.')
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
        || parent.canonicalize().map_err(error)? != parent
    {
        return Err("Choose a valid project name and destination.".into());
    }
    if files.len() > 1000 || !files.keys().any(|s| extension(Path::new(s)) == "tex") {
        return Err("Choose a template with a .tex file.".into());
    }
    let base = parent.join(name);
    if base.try_exists().map_err(error)? {
        return Err("A project with that name already exists.".into());
    }
    // Stage imports privately and publish the complete folder without replacing a prior project.
    let temp = tempfile::tempdir_in(parent).map_err(error)?;
    let mut total = 0;
    for (file, body) in files {
        let path = Path::new(&file);
        if !safe(&file)
            || file
                .split('/')
                .any(|part| matches!(part, "target" | "node_modules" | "Evidence"))
            || !(source(path)
                || media(path)
                || matches!(
                    extension(path).as_str(),
                    "txt" | "csv" | "dat" | "cfg" | "csl"
                ))
        {
            return Err(format!("Unsupported template file · {file}"));
        }
        let data = if media(path) {
            STANDARD.decode(&body).map_err(error)?
        } else {
            body.into_bytes()
        };
        total += data.len();
        if total > 32_000_000 {
            return Err("Choose a smaller template.".into());
        }
        let dest = temp.path().join(&file);
        fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&dest)
            .map_err(error)?
            .write_all(&data)
            .map_err(error)?;
    }
    let (mut lib, mut result) = project(temp.path().to_owned())?;
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let from = CString::new(temp.path().as_os_str().as_bytes()).map_err(error)?;
        let to = CString::new(base.as_os_str().as_bytes()).map_err(error)?;
        // Both C strings live through the call. RENAME_EXCL forbids replacing existing paths.
        if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } != 0 {
            return Err(error(std::io::Error::last_os_error()));
        }
    }
    #[cfg(not(target_os = "macos"))]
    fs::rename(temp.path(), &base).map_err(error)?;
    let _ = temp.keep();
    lib.directory = base.canonicalize().map_err(error)?;
    result["folder"] = json!(name);
    result["path"] = json!(lib.directory);
    Ok((lib, result))
}
#[tauri::command]
pub async fn create_project(
    app: AppHandle,
    name: String,
    destination: PathBuf,
    files: Files,
) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut picked = state.destination.lock().unwrap();
        if picked.as_ref() != Some(&destination) {
            return Err("Choose a destination again.".into());
        }
        let (lib, result) = new_project(&destination, &name, files)?;
        *picked = None;
        Ok(mount(&app, lib, result))
    })
    .await
    .map_err(error)?
}
fn add(lib: &mut Library, path: &str, folder: bool) -> Result<()> {
    if !lib.folder
        || !safe(path)
        || path
            .split('/')
            .any(|part| matches!(part, "target" | "node_modules" | "Evidence"))
        || (!folder && !path.ends_with(".tex"))
    {
        return Err("Choose a valid file or folder name.".into());
    }
    let target = lib.directory.join(path);
    let parent = target.parent().ok_or("Choose a project folder.")?;
    if parent.canonicalize().map_err(error)? != parent {
        return Err("Choose a folder inside this project.".into());
    }
    if folder {
        fs::create_dir(target).map_err(error)?;
    } else {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(error)?;
        lib.originals.insert(path.into(), String::new());
    }
    Ok(())
}
#[tauri::command]
pub fn create_item(state: tauri::State<'_, State>, path: String, folder: bool) -> Result<()> {
    add(&mut state.library.lock().unwrap(), &path, folder)
}
#[tauri::command]
pub async fn read_media(app: AppHandle, path: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let lib = state.library.lock().unwrap();
        let file = lib.directory.join(&path);
        if !lib.folder
            || !safe(&path)
            || !media(&file)
            || !file.is_file()
            || file.canonicalize().map_err(error)? != file
            || file.metadata().map_err(error)?.len() > 45_000_000
        {
            return Err("Choose a PDF or image up to 45 MB in this project.".into());
        }
        Ok(STANDARD.encode(fs::read(file).map_err(error)?))
    })
    .await
    .map_err(error)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_tree_uses_only_source_and_preview_paths() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        for dir in [
            "empty",
            "scripts/subdir",
            "figures/photos",
            "book/parts",
            "data",
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "main.tex",
            "book/parts/a.tex",
            "figures/photos/a.png",
            "scripts/subdir/a.py",
            "data/values.csv",
        ] {
            fs::write(root.join(file), "").unwrap();
        }
        let (_, result) = project(root.to_owned()).unwrap();
        assert_eq!(
            result["files"],
            json!({"main.tex":"", "book/parts/a.tex":""})
        );
        assert_eq!(result["media"], json!(["figures/photos/a.png"]));
        assert!(result.get("folders").is_none());
        // Data files remain available to the compiler even when absent from Files.
        let mut inputs = vec![];
        collect(root, root, &mut inputs, &mut 5000).unwrap();
        assert!(inputs.contains(&PathBuf::from("data/values.csv")));
    }

    #[test]
    fn home_and_files() {
        let temp = tempfile::tempdir().unwrap();
        let parent = temp.path().canonicalize().unwrap();
        let files = Files::from([
            ("main.tex".into(), "Original".into()),
            ("fig/picture.png".into(), "YQ==".into()),
        ]);
        let (mut lib, doc) = new_project(&parent, "Chương 1", files.clone()).unwrap();
        assert_eq!(doc["media"][0], "fig/picture.png");
        assert!(new_project(&parent, "Chương 1", files.clone()).is_err());
        assert!(new_project(&parent, "../escape", files).is_err());
        assert!(add(&mut lib, "main.tex", false).is_err());
        assert!(add(&mut lib, "../escape.tex", false).is_err());
        add(&mut lib, "fig/parts", true).unwrap();
        add(&mut lib, "fig/parts/a.tex", false).unwrap();
        add(&mut lib, "empty", true).unwrap();
        save(
            &mut lib,
            Files::from([("fig/parts/a.tex".into(), "Body".into())]),
        )
        .unwrap();
        let (_, next) = project(lib.directory.clone()).unwrap();
        assert_eq!(next["files"]["fig/parts/a.tex"], "Body");
        assert_eq!(next["files"]["main.tex"], "Original");
        assert!(lib.directory.join("empty").is_dir());
        assert!(next.get("folders").is_none());
        let file = parent.join("history.json");
        record(&file, &lib.directory).unwrap();
        record(&file, &lib.directory).unwrap();
        assert_eq!(recent(&file).len(), 1);
    }
}
