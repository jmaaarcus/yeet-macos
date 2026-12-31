#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
mod assets;
mod format;
mod mac_symbols;
mod projects;

type Files = BTreeMap<String, String>;
type Result<T> = std::result::Result<T, String>;
#[derive(Default)]
struct Library {
    directory: PathBuf,
    originals: Files,
    folder: bool,
}
#[derive(Default)]
struct State {
    library: Mutex<Library>,
    pending: Mutex<Option<PathBuf>>,
    destination: Mutex<Option<PathBuf>>,
    compiling: AtomicBool,
    stop: AtomicBool,
}
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}
fn source(path: &Path) -> bool {
    matches!(
        extension(path).as_str(),
        "tex" | "bib" | "sty" | "cls" | "bst" | "bbx" | "cbx" | "def" | "clo"
    )
}
fn safe(name: &str) -> bool {
    name.len() < 512
        && name.split('/').all(|n| {
            !n.is_empty()
                && !n.starts_with(['.', '-'])
                && n.chars().all(|c| {
                    c.is_alphanumeric()
                        || " _.()-".contains(c)
                        || ('\u{300}'..='\u{36f}').contains(&c)
                })
        })
}
fn collect(dir: &Path, base: &Path, paths: &mut Vec<PathBuf>, budget: &mut usize) -> Result<()> {
    for item in fs::read_dir(dir).map_err(error)? {
        let entry = item.map_err(error)?;
        if *budget == 0 {
            return Err("Choose a smaller project folder.".into());
        }
        *budget -= 1;
        let kind = entry.file_type().map_err(error)?;
        let path = entry.path();
        let name = path.strip_prefix(base).map_err(error)?;
        if !safe(&name.to_string_lossy()) {
            continue;
        }
        if kind.is_dir()
            && !matches!(
                entry.file_name().to_str(),
                Some("node_modules" | "target" | "Evidence")
            )
        {
            collect(&path, base, paths, budget)?;
        } else if kind.is_file()
            && (source(&path)
                || projects::media(&path)
                || matches!(
                    extension(&path).as_str(),
                    "csv" | "dat" | "txt" | "cfg" | "csl"
                ))
        {
            paths.push(name.to_owned());
        }
    }
    Ok(())
}
fn project(path: PathBuf) -> Result<(Library, Value)> {
    let absolute = path.canonicalize().map_err(error)?;
    let folder = absolute.is_dir();
    let directory = if folder {
        absolute.clone()
    } else {
        absolute.parent().ok_or("Missing parent folder")?.to_owned()
    };
    let mut paths = vec![];
    if folder {
        collect(&directory, &directory, &mut paths, &mut 5000)?
    } else {
        paths.push(absolute.strip_prefix(&directory).map_err(error)?.to_owned())
    }
    let mut files = Files::new();
    let mut size = 0;
    let media = paths
        .iter()
        .filter(|file| projects::media(file))
        .collect::<Vec<_>>();
    for file in paths.iter().filter(|p| source(p)) {
        let source = directory.join(file);
        size += source.metadata().map_err(error)?.len();
        if size > 24_000_000 {
            return Err("Choose a smaller project (up to 24 MB of text).".into());
        }
        files.insert(
            file.to_str().ok_or("Invalid filename")?.into(),
            fs::read_to_string(source).map_err(error)?,
        );
    }
    if files.is_empty() {
        return Err("Choose a LaTeX file or project folder.".into());
    }
    // Files derives its directory tree from the visible sources and previews.
    // Compilation-only inputs such as CSV files must not introduce empty rows.
    let result = json!({
        "project": folder,
        "media": media,
        "files": files,
        "folder": directory.file_name().unwrap_or_default().to_string_lossy(),
        "path": directory,
    });
    Ok((
        Library {
            directory,
            originals: files,
            folder,
        },
        result,
    ))
}
#[tauri::command]
async fn open_project(app: AppHandle, kind: String) -> Result<Option<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let path = if kind == "pending" {
            state.pending.lock().unwrap().take()
        } else if let Some(id) = kind.strip_prefix("recent:") {
            Some(projects::previous(&app, id)?)
        } else {
            let picker = app.dialog().file();
            let selection = if kind == "folder" {
                picker.blocking_pick_folder()
            } else {
                picker
                    .add_filter("LaTeX", &["tex", "bib", "cls", "sty", "bst"])
                    .blocking_pick_file()
            };
            selection.and_then(|v| v.into_path().ok())
        };
        let Some(path) = path else { return Ok(None) };
        let (current, result) = project(path)?;
        Ok(Some(projects::mount(&app, current, result)))
    })
    .await
    .map_err(error)?
}
fn atomic(path: &Path, data: &[u8], previous: Option<&str>) -> Result<()> {
    let mut temp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing folder")?).map_err(error)?;
    temp.write_all(data).map_err(error)?;
    temp.as_file().sync_all().map_err(error)?;
    if path.try_exists().map_err(error)? {
        let info = path.symlink_metadata().map_err(error)?;
        if !info.is_file() || info.permissions().readonly() {
            return Err("This file cannot be replaced.".into());
        }
        temp.as_file()
            .set_permissions(info.permissions())
            .map_err(error)?;
    }
    if let Some(text) = previous {
        if fs::read(path).ok().as_deref() != Some(text.as_bytes()) {
            return Err("File changed on disk. Use Save As to keep your edits.".into());
        }
    }
    temp.persist(path).map_err(error)?;
    Ok(())
}
fn save(lib: &mut Library, files: Files) -> Result<()> {
    for (name, text) in files {
        let original = lib
            .originals
            .get(&name)
            .ok_or("Reopen the file to save it.")?;
        if &text == original {
            continue;
        }
        let target = lib.directory.join(&name);
        if target.canonicalize().map_err(error)? != target {
            return Err("The file moved. Use Save As.".into());
        }
        atomic(&target, text.as_bytes(), Some(original))?;
        lib.originals.insert(name, text);
    }
    Ok(())
}
#[tauri::command]
async fn save_project(
    app: AppHandle,
    files: Files,
    as_name: Option<String>,
) -> Result<Option<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut lib = state.library.lock().unwrap();
        if let Some(name) = as_name {
            let Some(file) = app
                .dialog()
                .file()
                .set_file_name(&name)
                .add_filter("LaTeX", &["tex", "bib", "sty", "cls", "bst"])
                .blocking_save_file()
            else {
                return Ok(None);
            };
            let mut path = file.into_path().map_err(error)?;
            if path.extension().is_none() {
                path.set_extension("tex");
            }
            if !source(&path) {
                return Err("Choose a LaTeX file extension.".into());
            }
            atomic(
                &path,
                files.get(&name).ok_or("Missing draft")?.as_bytes(),
                None,
            )?;
            let (current, result) = project(path)?;
            *lib = current;
            return Ok(Some(result));
        }
        save(&mut lib, files)?;
        Ok(Some(json!(true)))
    })
    .await
    .map_err(error)?
}
#[tauri::command]
async fn save_pdf(app: AppHandle, name: String, bytes: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(name)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
        else {
            return Ok(());
        };
        let path = file.into_path().map_err(error)?;
        let data = STANDARD.decode(bytes).map_err(error)?;
        if extension(&path) != "pdf" || !data.starts_with(b"%PDF-") {
            return Err("Choose a PDF file.".into());
        }
        atomic(&path, &data, None)
    })
    .await
    .map_err(error)?
}
#[tauri::command]
async fn last_pdf(app: AppHandle, root: String) -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let lib = state.library.lock().unwrap();
        if !lib.originals.contains_key(&root) || !root.to_lowercase().ends_with(".tex") {
            return Ok(None);
        }
        let source = lib.directory.join(root);
        let file = source.with_extension("pdf");
        if !file.is_file()
            || file.canonicalize().map_err(error)? != file
            || file.metadata().map_err(error)?.len() > 45_000_000
        {
            return Ok(None);
        }
        let data = fs::read(file).map_err(error)?;
        Ok(data.starts_with(b"%PDF-").then(|| STANDARD.encode(data)))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
fn format_tex(source: String) -> String {
    format::format(&source, 4)
}
#[tauri::command]
fn stop_compile(state: tauri::State<'_, State>) {
    state.stop.store(true, Ordering::Release)
}

fn build(
    lib: &Library,
    files: &Files,
    root: &str,
    engine: &str,
    stop: &AtomicBool,
) -> Result<String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let mode = match engine {
        "xelatex" => "-pdfxe",
        "lualatex" => "-pdflua",
        "pdflatex" => "-pdf",
        _ => return Err("Unknown TeX engine.".into()),
    };
    if !safe(root) || !root.to_lowercase().ends_with(".tex") || !files.contains_key(root) {
        return Err("Select a .tex file with a standard filename.".into());
    }
    let tmp = tempfile::tempdir().map_err(error)?;
    let dir = tmp.path();
    // No user latexmkrc or compilation in the original folder.
    if lib.folder {
        let mut paths = vec![];
        collect(&lib.directory, &lib.directory, &mut paths, &mut 5000)?;
        for name in paths {
            if files.contains_key(name.to_string_lossy().as_ref())
                || name == Path::new(root).with_extension("pdf")
            {
                continue;
            }
            let origin = lib.directory.join(&name);
            if origin.canonicalize().map_err(error)? != origin {
                return Err(format!("Project path changed: {}", name.display()));
            }
            let dest = dir.join(&name);
            fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
            assets::stage(&origin, &dest, stop)
                .map_err(|reason| format!("{}: {reason}", name.display()))?;
        }
    }
    for (name, body) in files {
        if stop.load(Ordering::Acquire) {
            return Err("Compilation stopped.".into());
        }
        if !safe(name) || !source(Path::new(name)) {
            return Err(format!("Unsupported filename: {name}"));
        }
        let dest = dir.join(name);
        fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
        fs::write(dest, body).map_err(error)?;
    }
    let main = dir.join(root);
    let log = dir.join(".build-log");
    let output = fs::File::create(&log).map_err(error)?;
    let mut child = Command::new("latexmk")
        .current_dir(main.parent().unwrap())
        .process_group(0)
        .env_clear()
        .env(
            "PATH",
            "/Library/TeX/texbin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
        )
        .env("HOME", dir)
        .env("TMPDIR", dir)
        .env("openin_any", "p")
        .env("openout_any", "p")
        .env("shell_escape", "f")
        .args([
            "-norc",
            mode,
            "-no-shell-escape",
            "-interaction=nonstopmode",
            "-halt-on-error",
            "-file-line-error",
            "-synctex=1",
        ])
        .arg(main.file_name().unwrap())
        .stdin(Stdio::null())
        .stdout(output.try_clone().map_err(error)?)
        .stderr(output)
        .spawn()
        .map_err(|_| {
            "Install MacTeX with latexmk to compile PDFs. You can still edit and save.".to_string()
        })?;
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(error)? {
            break status;
        }
        if stop.load(Ordering::Acquire) || start.elapsed() > Duration::from_secs(120) {
            // This command owns a private process group including TeX and bibliography tools.
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.wait();
            return Err(if stop.load(Ordering::Acquire) {
                "Compilation stopped."
            } else {
                "Compilation timed out."
            }
            .into());
        }
        std::thread::sleep(Duration::from_millis(75));
    };
    let pdf = main.with_extension("pdf");
    if !status.success() || !pdf.is_file() {
        let output = fs::read_to_string(log).unwrap_or_default();
        let lines: Vec<_> = output.lines().collect();
        let index = lines
            .iter()
            .position(|l| l.contains(".tex:") || l.starts_with('!') || l.contains("Error:"))
            .unwrap_or(lines.len().saturating_sub(14));
        return Err(lines[index..]
            .iter()
            .take(12)
            .copied()
            .collect::<Vec<_>>()
            .join("\n")
            .chars()
            .take(1800)
            .collect());
    }
    Ok(STANDARD.encode(fs::read(pdf).map_err(error)?))
}
#[tauri::command]
async fn compile(
    app: AppHandle,
    files: Files,
    root: String,
    engine: String,
    mounted: bool,
) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        if state.compiling.swap(true, Ordering::AcqRel) {
            return Err("Already compiling.".into());
        }
        state.stop.store(false, Ordering::Release);
        let empty = Library::default();
        let library = state.library.lock().unwrap();
        let result = build(
            if mounted { &library } else { &empty },
            &files,
            &root,
            &engine,
            &state.stop,
        );
        state.compiling.store(false, Ordering::Release);
        result
    })
    .await
    .map_err(error)?
}
fn main() {
    tauri::Builder::default()
        .manage(State::default())
        .setup(|app| {
            use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
            let menu = Menu::default(app.handle())?;
            let items = menu.items()?;
            if let Some(name) = items.first().and_then(|m| m.as_submenu()) {
                name.insert(
                    &MenuItem::with_id(
                        app,
                        "yeet.update",
                        "Check for Updates…",
                        true,
                        None::<&str>,
                    )?,
                    1,
                )?;
                name.insert(
                    &MenuItem::with_id(
                        app,
                        "yeet.settings",
                        "Settings…",
                        true,
                        Some("CmdOrCtrl+,"),
                    )?,
                    2,
                )?;
            }
            if let Some(file) = items.get(1).and_then(|m| m.as_submenu()) {
                for (pos, (id, title, key)) in [
                    ("new", "New Project…", "CmdOrCtrl+N"),
                    ("file", "Open File…", "CmdOrCtrl+O"),
                    ("folder", "Open Folder…", "CmdOrCtrl+Shift+O"),
                    ("save", "Save", "CmdOrCtrl+S"),
                    ("saveAs", "Save As…", "CmdOrCtrl+Shift+S"),
                ]
                .into_iter()
                .enumerate()
                {
                    file.insert(
                        &MenuItem::with_id(app, format!("yeet.{id}"), title, true, Some(key))?,
                        pos,
                    )?;
                }
                file.insert(&PredefinedMenuItem::separator(app)?, 5)?;
            }
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            if let Some(action) = event.id().as_ref().strip_prefix("yeet.") {
                let _ = app.emit("yeet-menu", action.to_owned());
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            mac_symbols::studio_symbols,
            open_project,
            projects::recent_projects,
            projects::pick_destination,
            projects::clear_destination,
            projects::create_project,
            projects::create_item,
            projects::read_media,
            save_project,
            save_pdf,
            format_tex,
            last_pdf,
            compile,
            stop_compile
        ])
        .build(tauri::generate_context!())
        .expect("Yeet failed to start")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested {
                code: None,
                ref api,
                ..
            } = event
            {
                if let Some(window) = app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = window.close();
                }
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls, .. } = event {
                if let Some(file) = urls
                    .into_iter()
                    .find_map(|u| u.to_file_path().ok().filter(|p| p.is_dir() || source(p)))
                {
                    *app.state::<State>().pending.lock().unwrap() = Some(file);
                    let _ = app.emit("yeet-open", ());
                }
            }
        });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_and_opened_file_have_a_string_title() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("Chương 1");
        fs::create_dir(&dir).unwrap();
        let file = dir.join("main.tex");
        fs::write(&file, "Text").unwrap();
        for path in [file, dir] {
            let (_, reply) = project(path).unwrap();
            assert_eq!(reply["folder"].as_str().unwrap().chars().next(), Some('C'));
            assert_eq!(reply["files"]["main.tex"], "Text");
        }
    }
    #[test]
    fn disk_conflict() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("demo.tex");
        fs::write(&file, "One").unwrap();
        let (mut lib, _) = project(file.clone()).unwrap();
        fs::write(&file, "Changed").unwrap();
        assert!(save(&mut lib, Files::from([("demo.tex".into(), "Two".into())])).is_err());
        assert_eq!(fs::read_to_string(file).unwrap(), "Changed");
    }
    #[test]
    #[ignore = "requires MacTeX"]
    fn compile_beside_large_datasets() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        fs::create_dir(dir.join("data")).unwrap();
        let raw = dir.join("data/raw.csv");
        fs::File::create(&raw)
            .unwrap()
            .set_len(197_303_085)
            .unwrap();
        fs::write(dir.join("data/result.csv"), "Sample").unwrap();
        fs::write(dir.join("chapter.tex"), r"\input{data/result.csv}").unwrap();
        fs::write(
            dir.join("main.tex"),
            r"\documentclass{article}\begin{document}\input{chapter}\end{document}",
        )
        .unwrap();
        let (lib, _) = project(dir.to_owned()).unwrap();
        let pdf = build(
            &lib,
            &lib.originals,
            "main.tex",
            "xelatex",
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(STANDARD.decode(pdf).unwrap().starts_with(b"%PDF-"));
        assert_eq!(fs::metadata(&raw).unwrap().len(), 197_303_085);
        assert!(!dir.join("main.pdf").exists());
    }
    #[test]
    #[ignore = "requires MacTeX"]
    fn latex_project() {
        let files = Files::from([
            (
                "main.tex".into(),
                r"\documentclass{article}\begin{document}\input{chapter}\end{document}".into(),
            ),
            ("chapter.tex".into(), "Hello!".into()),
        ]);
        let bytes = build(
            &Library::default(),
            &files,
            "main.tex",
            "xelatex",
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(STANDARD.decode(bytes).unwrap().starts_with(b"%PDF-"));
    }
}
