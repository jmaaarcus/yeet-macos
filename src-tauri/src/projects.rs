use super::*;

pub(super) fn relocated(app: &AppHandle, old: &Path, new: &Path) -> Result<()> {
    let file = history(app)?;
    let mut rows = recent(&file);
    if !rows.iter().any(|row| row["id"] == json!(old)) {
        return Ok(());
    }
    rows.retain(|row| row["id"] != json!(new));
    for row in &mut rows {
        if row["id"] == json!(old) {
            row["id"] = json!(new);
            row["directory"] = json!(new);
            row["title"] = json!(new.file_name().unwrap_or_default().to_string_lossy());
            row["folderId"] = json!(folder_id(new));
        }
    }
    atomic(&file, &serde_json::to_vec(&rows).map_err(error)?, None)
}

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
pub async fn recent_projects(app: AppHandle) -> Result<Vec<Value>> {
    tauri::async_runtime::spawn_blocking(move || Ok(listed(&history(&app)?)))
        .await
        .map_err(error)?
}
// Match the folder the user actually saw when Home was displayed. A different
// folder or a symlink can appear at the same path between opening and confirming.
fn folder_id(path: &Path) -> Option<String> {
    let meta = path.symlink_metadata().ok()?;
    if !meta.is_dir() || path.canonicalize().ok()? != path || path.parent()?.parent().is_none() {
        return None;
    }
    #[cfg(windows)]
    if path.components().count() <= 3
        || path
            .components()
            .any(|part| part.as_os_str().eq_ignore_ascii_case("$Recycle.Bin"))
    {
        return None;
    }
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let home = PathBuf::from(home).canonicalize().ok()?;
        if home.starts_with(path)
            || (path.parent() == Some(&home)
                && matches!(
                    path.file_name()?.to_str()?,
                    "Documents"
                        | "Applications"
                        | "Pictures"
                        | "Movies"
                        | "Desktop"
                        | "Downloads"
                        | "Music"
                        | "Public"
                        | "Library"
                ))
        {
            return None;
        }
    }
    if path
        .components()
        .any(|part| part.as_os_str().to_string_lossy().starts_with(".Trash"))
    {
        return None;
    }
    let (dev, ino) = identity(path, &meta).ok()?;
    Some(format!("{}:{}:{:?}", dev, ino, meta.created().ok()?))
}
// A missing identity can also mean permission denied, a replaced folder or
// an unmounted drive. Only prune a confirmed missing path on an available volume.
pub(super) fn missing_folder(path: &Path) -> bool {
    if !path.is_absolute()
        || !matches!(path.symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
    {
        return false;
    }
    if let Ok(relative) = path.strip_prefix("/Volumes") {
        let Some(volume) = relative.iter().next() else {
            return false;
        };
        if !Path::new("/Volumes").join(volume).is_dir() {
            return false;
        }
    }
    for parent in path.ancestors().skip(1) {
        match parent.symlink_metadata() {
            Ok(m) => {
                return m.is_dir()
                    && parent.canonicalize().ok().as_deref() == Some(parent)
                    && fs::read_dir(parent).is_ok()
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return false,
        }
    }
    false
}

fn listed(file: &Path) -> Vec<Value> {
    let Ok(original) = fs::read_to_string(file) else {
        return vec![];
    };
    let Ok(mut entries) = serde_json::from_str::<Vec<Value>>(&original) else {
        return vec![];
    };
    let count = entries.len();
    entries.retain(|row| {
        !row["id"]
            .as_str()
            .is_some_and(|id| missing_folder(Path::new(id)))
    });
    if entries.len() != count {
        // Don't overwrite a concurrent Open Folder or rename, and never
        // persist the transient identity tokens supplied to delete_project.
        if let Ok(data) = serde_json::to_vec(&entries) {
            let _ = atomic(file, &data, Some(&original));
        }
    }
    for row in &mut entries {
        let Some(name) = row["id"].as_str() else {
            continue;
        };
        let current = folder_id(Path::new(name));
        if let Some(id) = current {
            if row["folderId"].as_str().is_none_or(|prior| prior == id) {
                row["identity"] = json!(id);
            }
        }
    }
    entries
}
fn delete_recent(
    file: &Path,
    libraries: &mut Libraries,
    id: &str,
    expected: Option<&str>,
    to_trash: bool,
    move_item: impl FnOnce(&Path) -> Result<()>,
) -> Result<Vec<Value>> {
    let mut rows = recent(file);
    // Finder can remove the folder while the confirmation sheet is open.
    // Refreshing Recents is sufficient. Never send a replacement to Trash.
    if missing_folder(Path::new(id)) {
        return Ok(listed(file));
    }
    let row = rows
        .iter()
        .find(|e| e["id"] == id)
        .ok_or("This project is no longer in Recents.")?;
    if to_trash {
        let path = Path::new(id);
        let token = expected.ok_or("Reopen this folder to confirm its location.")?;
        if row["directory"] != id
            || row["folderId"].as_str().is_some_and(|old| old != token)
            || folder_id(path).as_deref() != Some(token)
        {
            return Err("The project folder changed. Reopen it to confirm its location.".into());
        }
        if libraries.overlaps(path, path) {
            return Err("Close other tabs using this folder first.".into());
        }
        move_item(path)?;
        libraries.remove(path);
    }
    rows.retain(|row| row["id"] != id);
    atomic(file, &serde_json::to_vec(&rows).map_err(error)?, None)?;
    Ok(listed(file))
}

#[tauri::command]
pub async fn delete_project(
    app: AppHandle,
    id: String,
    identity: Option<String>,
    trash: bool,
) -> Result<Vec<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libs = state.libraries.lock().unwrap();
        if trash && state.jobs.running(Path::new(&id)) {
            return Err("Wait for compilation to finish.".into());
        }
        delete_recent(
            &history(&app)?,
            &mut libs,
            &id,
            identity.as_deref(),
            trash,
            items::trash,
        )
    })
    .await
    .map_err(error)?
}

fn record(file: &Path, path: &Path) -> Result<()> {
    let mut entries = recent(file);
    let id = path.to_str().ok_or("Invalid folder name")?;
    entries.retain(|entry| entry["id"] != id);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(error)?
        .as_millis() as u64;
    entries.insert(0,json!({"id":id,"directory":id,"folderId":folder_id(path),"title":path.file_name().unwrap_or_default().to_string_lossy(),"stamp":stamp}));
    entries.truncate(15);
    fs::create_dir_all(file.parent().ok_or("Missing history directory")?).map_err(error)?;
    atomic(file, &serde_json::to_vec(&entries).map_err(error)?, None)
}
pub fn previous(app: &AppHandle, id: &str) -> Result<PathBuf> {
    let path = PathBuf::from(id);
    if !listed(&history(app)?).iter().any(|v| v["id"] == id)
        || path.canonicalize().ok().as_ref() != Some(&path)
        || !path.is_dir()
    {
        return Err("This project moved. Locate it with Open Folder.".into());
    }
    Ok(path)
}
// Only folders and individual files selected by the user enter this map.
// Reopening a tab must never reset its original text or deferred conflicts.
#[derive(Default)]
pub struct Libraries(BTreeMap<PathBuf, Library>);

impl Library {
    pub fn source_text(&self, target: &Path) -> Option<&str> {
        let name = relative(target.strip_prefix(&self.directory).ok()?);
        self.originals.get(&name).map(String::as_str)
    }
}

impl Libraries {
    pub fn insert(&mut self, lib: Library, mut project: Value) -> Value {
        let key = if lib.folder {
            lib.directory.clone()
        } else {
            lib.directory.join(
                lib.originals
                    .keys()
                    .next()
                    .expect("a file project has one source"),
            )
        };
        project["tab"] = json!(key);
        self.0.entry(key).or_insert(lib);
        project
    }
    pub fn get(&mut self, key: &Path) -> Result<&mut Library> {
        self.0
            .get_mut(key)
            .ok_or_else(|| "This project tab is closed.".into())
    }
    pub fn used_by_other(&self, target: &Path, current: Option<&Path>) -> bool {
        self.0
            .iter()
            .any(|(key, lib)| Some(key.as_path()) != current && lib.source_text(target).is_some())
    }
    pub fn overlaps(&self, tab: &Path, target: &Path) -> bool {
        self.0.iter().any(|(key, lib)| {
            key != tab && (key.starts_with(target) || (lib.folder && target.starts_with(key)))
        })
    }
    pub fn relocate(&mut self, old: &Path, new: &Path) -> Result<()> {
        if old == new {
            return Ok(());
        }
        if self.0.contains_key(new) {
            return Err("The new location is open in another tab.".into());
        }
        let lib = self.0.remove(old).ok_or("This project tab is closed.")?;
        self.0.insert(new.to_owned(), lib);
        Ok(())
    }
    pub fn remove(&mut self, key: &Path) {
        self.0.remove(key);
    }
}

#[tauri::command]
pub fn close_project(state: tauri::State<'_, State>, tab: PathBuf) {
    state.libraries.lock().unwrap().remove(&tab);
}

pub fn mount(app: &AppHandle, lib: Library, project: Value) -> Value {
    if lib.folder {
        // Failure to persist recents must never prevent access to a chosen folder.
        let _ = history(app).and_then(|file| record(&file, &lib.directory));
    }
    app.state::<State>()
        .libraries
        .lock()
        .unwrap()
        .insert(lib, project)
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
    #[cfg(windows)]
    if !win::component(name) {
        return Err("Choose a valid project name.".into());
    }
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
    #[cfg(windows)]
    win::rename(temp.path(), &base)?;
    #[cfg(not(any(windows, target_os = "macos")))]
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
    lib.index.track(&lib.directory, path);
    Ok(())
}
#[tauri::command]
pub fn create_item(
    state: tauri::State<'_, State>,
    tab: PathBuf,
    path: String,
    folder: bool,
) -> Result<()> {
    add(state.libraries.lock().unwrap().get(&tab)?, &path, folder)
}
#[tauri::command]
pub async fn read_media(app: AppHandle, tab: PathBuf, path: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        let lib = libraries.get(&tab)?;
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
    #[cfg(unix)]
    #[test]
    fn prunes_only_missing_folders_and_never_trashes_an_absent_project() {
        let t = tempfile::tempdir().unwrap();
        let base = t.path().canonicalize().unwrap();
        let file = base.join("recent.json");
        let active = base.join("xác suất");
        let gone = base.join("xác suất draft");
        let changed = base.join("replacement");
        let offline = Path::new("/Volumes/yeet-test-no-such-device/books");
        for p in [&active, &gone, &changed] {
            fs::create_dir(p).unwrap();
            record(&file, p).unwrap();
        }
        record(&file, offline).unwrap();
        fs::remove_dir(&gone).unwrap();
        fs::remove_dir(&changed).unwrap();
        std::os::unix::fs::symlink(&active, &changed).unwrap();
        let rows = listed(&file);
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().all(|v| v["id"] != json!(gone)));
        assert!(rows.iter().any(|v| v["id"] == json!(offline)));
        assert!(rows
            .iter()
            .any(|v| v["id"] == json!(changed) && v["identity"].is_null()));
        assert!(recent(&file).iter().all(|v| v.get("identity").is_none()));
        assert_eq!(recent(&file).len(), 3);
        let mut libs = Libraries::default();
        let id = active.to_str().unwrap();
        fs::remove_dir(&active).unwrap();
        let result = delete_recent(&file, &mut libs, id, None, true, |_| panic!()).unwrap();
        assert_eq!(result.len(), 2);
        assert!(changed.is_symlink());
    }

    #[test]
    fn project_removal_requires_matching_recents_identity_and_no_nested_tab() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().canonicalize().unwrap();
        let path = dir.join("book");
        let id = path.to_str().unwrap();
        let file = dir.join("recent.json");
        let mut libs = Libraries::default();
        fs::create_dir(&path).unwrap();
        fs::write(path.join("main.tex"), "one").unwrap();
        record(&file, &path).unwrap();
        let token = folder_id(&path).unwrap();
        assert_eq!(listed(&file)[0]["identity"], token);
        assert!(delete_recent(&file, &mut libs, "/", None, true, |_| panic!()).is_err());
        let (single, value) = project(path.join("main.tex")).unwrap();
        libs.insert(single, value);
        assert!(delete_recent(&file, &mut libs, id, Some(&token), true, |_| panic!()).is_err());
        libs.remove(&path.join("main.tex"));
        fs::rename(&path, dir.join("old")).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(delete_recent(&file, &mut libs, id, Some(&token), true, |_| panic!()).is_err());
        assert!(
            delete_recent(&file, &mut libs, id, None, false, |_| panic!())
                .unwrap()
                .is_empty()
        );
        assert!(path.exists());
        fs::write(path.join("main.tex"), "another project").unwrap();
        record(&file, &path).unwrap();
        let token = folder_id(&path).unwrap();
        let (open, value) = project(path.clone()).unwrap();
        libs.insert(open, value);
        assert!(
            delete_recent(&file, &mut libs, id, Some(&token), true, |_| Err(
                "Trash unavailable".into()
            ))
            .is_err()
        );
        assert!(libs.get(&path).is_ok());
        assert!(
            delete_recent(&file, &mut libs, id, Some(&token), true, |p| fs::rename(
                p,
                dir.join("trash")
            )
            .map_err(error))
            .unwrap()
            .is_empty()
        );
        assert!(libs.get(&path).is_err());
        assert!(dir.join("trash/main.tex").is_file());
    }

    #[test]
    fn project_tabs_isolate_sources_and_preserve_conflicts_on_reopen() {
        let root = tempfile::tempdir().unwrap();
        let mut libs = Libraries::default();
        let parent = root.path().canonicalize().unwrap();
        let a = parent.join("First");
        let b = parent.join("Second");
        let main = "main.tex";
        for folder in [&a, &b] {
            fs::create_dir(folder).unwrap();
            fs::write(folder.join(main), "initial").unwrap();
            let (lib, project) = project(folder.clone()).unwrap();
            let key = libs.insert(lib, project);
            assert_eq!(key["tab"], json!(folder));
        }
        fs::write(a.join(main), "external").unwrap();
        let (lib, original) = project(a.clone()).unwrap();
        libs.insert(lib, original);
        assert_eq!(libs.0.len(), 2);
        assert_eq!(
            versions::next(libs.get(&a).unwrap(), false).unwrap()["disk"],
            "external"
        );
        assert!(libs.used_by_other(&a.join(main), Some(&b)));
        assert!(!libs.used_by_other(&a.join(main), Some(&a)));
        save(
            libs.get(&b).unwrap(),
            Files::from([(main.into(), "second".into())]),
        )
        .unwrap();
        add(libs.get(&b).unwrap(), "new.tex", false).unwrap();
        assert!(!a.join("new.tex").exists());
        assert_eq!(fs::read_to_string(a.join(main)).unwrap(), "external");
        assert_eq!(fs::read_to_string(b.join(main)).unwrap(), "second");
        libs.remove(&a);
        assert!(libs.get(&a).is_err());
        assert!(libs.get(&b).is_ok());
        for name in [main, "new.tex"] {
            let path = b.join(name);
            let (lib, single) = project(path.clone()).unwrap();
            assert_eq!(libs.insert(lib, single)["tab"], json!(path));
        }
        assert_eq!(libs.0.len(), 3);
    }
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
    #[ignore = "requires MacTeX"]
    fn new_file_in_nested_folder_saves_a_pdf_and_keeps_last_success() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("main.tex"), "Unrelated").unwrap();
        let (mut lib, _) = project(tmp.path().into()).unwrap();
        let root = "hình/đề A.tex";
        let name = "hình/đề A.pdf";
        add(&mut lib, "hình", true).unwrap();
        add(&mut lib, root, false).unwrap();
        let body = r"\documentclass{article}
\usepackage{amsmath}
\begin{document}
\[\dfrac{1}{2}\begin{pmatrix}a&b\\c&d\end{pmatrix}\]
\end{document}";
        save(&mut lib, Files::from([(root.into(), body.into())])).unwrap();
        let output = output::Output::prepare(&lib, root, false).unwrap();
        let (pdf, _, map) = build(
            &lib,
            &lib.originals,
            root,
            "xelatex",
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(map.is_some());
        assert_eq!(output.write(&pdf).unwrap(), name);
        let (_, reopened) = project(tmp.path().into()).unwrap();
        assert_eq!(reopened["media"], json!([name]));
        let mut broken = lib.originals.clone();
        broken.insert(root.to_string(), r"\badcontrolsequence".into());
        assert!(build(&lib, &broken, root, "xelatex", &AtomicBool::new(false)).is_err());
        assert_eq!(fs::read(tmp.path().join(name)).unwrap(), pdf);
        assert_eq!(fs::read_dir(tmp.path().join("hình")).unwrap().count(), 2);
        assert!(!tmp.path().join("main.pdf").exists());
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
