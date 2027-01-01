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
mod build_cache;
mod format;
mod items;
mod jobs;
mod mac_symbols;
mod output;
mod projects;
mod session;
mod synctex;
mod tex;
mod tree;
mod versions;
#[cfg(windows)]
mod win;

fn relative(path: &Path) -> String {
    #[cfg(windows)]
    return path.to_string_lossy().replace('\\', "/");
    #[cfg(not(windows))]
    path.to_string_lossy().into_owned()
}

#[cfg(unix)]
fn identity(_: &Path, m: &fs::Metadata) -> Result<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Ok((m.dev(), m.ino()))
}
#[cfg(windows)]
fn identity(path: &Path, _: &fs::Metadata) -> Result<(u64, u64)> {
    win::identity(path)
}

#[cfg(windows)]
fn attributes(m: &fs::Metadata) -> (i64, i64) {
    use std::os::windows::fs::MetadataExt;
    (m.last_write_time() as i64, m.len() as i64)
}
#[cfg(unix)]
fn attributes(m: &fs::Metadata) -> (i64, i64) {
    use std::os::unix::fs::MetadataExt;
    (m.mtime(), m.mtime_nsec())
}

type Files = BTreeMap<String, String>;
type Result<T> = std::result::Result<T, String>;
#[derive(Default)]
struct Library {
    builds: build_cache::Cache,
    directory: PathBuf,
    originals: Files,
    checked: BTreeMap<String, versions::Stamp>,
    index: tree::Index,
    folder: bool,
}
#[derive(Default)]
struct State {
    libraries: Mutex<projects::Libraries>,
    pending: Mutex<Option<PathBuf>>,
    destination: Mutex<Option<PathBuf>>,
    maps: synctex::Maps,
    jobs: jobs::Jobs,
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
            #[cfg(windows)]
            if !win::component(n) {
                return false;
            }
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
    walk(dir, base, paths, budget, &mut |_| Ok(()))
}
fn walk(
    dir: &Path,
    base: &Path,
    paths: &mut Vec<PathBuf>,
    budget: &mut usize,
    visit: &mut impl FnMut(&Path) -> Result<()>,
) -> Result<()> {
    visit(dir)?;
    for item in fs::read_dir(dir).map_err(error)? {
        let entry = item.map_err(error)?;
        if *budget == 0 {
            return Err("Choose a smaller project folder.".into());
        }
        *budget -= 1;
        let kind = entry.file_type().map_err(error)?;
        let path = entry.path();
        let name = path.strip_prefix(base).map_err(error)?;
        #[cfg(windows)]
        if win::reparse(&entry.metadata().map_err(error)?) {
            continue;
        }
        if !safe(&relative(name)) {
            continue;
        }
        if kind.is_dir()
            && !matches!(
                entry.file_name().to_str(),
                Some("node_modules" | "target" | "Evidence")
            )
        {
            walk(&path, base, paths, budget, visit)?;
        } else if kind.is_file()
            && (source(&path)
                || projects::media(&path)
                || matches!(
                    extension(&path).as_str(),
                    "csv" | "dat" | "txt" | "cfg" | "csl"
                ))
        {
            paths.push(PathBuf::from(relative(name)));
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
    let (index, paths) = tree::Index::read(&absolute, folder)?;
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
        "inputs": paths.iter().filter(|f| !source(f) && !projects::media(f)).collect::<Vec<_>>(),
        "files": files,
        "folder": directory.file_name().unwrap_or_default().to_string_lossy(),
        "path": directory,
    });
    Ok((
        Library {
            builds: Default::default(),
            directory,
            originals: files,
            checked: BTreeMap::new(),
            index,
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
        lib.index.track(&lib.directory, &name);
        lib.originals.insert(name, text);
    }
    Ok(())
}
#[tauri::command]
async fn save_project(
    app: AppHandle,
    files: Files,
    as_name: Option<String>,
    tab: Option<PathBuf>,
) -> Result<Option<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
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
            let mut libraries = state.libraries.lock().unwrap();
            let destination = path.canonicalize().ok();
            if destination
                .as_deref()
                .is_some_and(|target| libraries.used_by_other(target, tab.as_deref()))
            {
                return Err("This file is open in another project tab.".into());
            }
            let data = files.get(&name).ok_or("Missing draft")?.as_bytes();
            // Save As can also point back at the original project.
            if let Some(key) = tab.as_deref() {
                let lib = libraries.get(key)?;
                let previous = destination
                    .as_deref()
                    .and_then(|target| lib.source_text(target));
                if let Err(reason) = atomic(&path, data, previous) {
                    if previous.is_some() {
                        if let Some(change) = versions::next(lib, true) {
                            return Ok(Some(change));
                        }
                    }
                    return Err(reason);
                }
            } else {
                atomic(&path, data, None)?;
            }
            let (current, result) = project(path)?;
            if let Some(key) = tab {
                libraries.remove(&key);
            }
            return Ok(Some(libraries.insert(current, result)));
        }
        let mut libraries = state.libraries.lock().unwrap();
        let lib = libraries.get(tab.as_deref().ok_or("Choose a file first.")?)?;
        // Check all open sources before writing any of them, including when a
        // previous version prompt was cancelled or an edit raced the timer.
        if let Some(change) = versions::next(lib, true) {
            return Ok(Some(change));
        }
        if let Err(reason) = save(lib, files) {
            if let Some(change) = versions::next(lib, true) {
                return Ok(Some(change));
            }
            return Err(reason);
        }
        Ok(Some(json!(true)))
    })
    .await
    .map_err(error)?
}
#[tauri::command]
fn enable_pdf_export(
    item: tauri::State<'_, tauri::menu::MenuItem<tauri::Wry>>,
    enabled: bool,
) -> Result<()> {
    item.set_enabled(enabled).map_err(error)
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
async fn last_pdf(
    app: AppHandle,
    tab: PathBuf,
    root: String,
    known: Option<String>,
    known_sync_id: Option<u64>,
) -> Result<Option<(Option<String>, Option<u64>, Option<String>)>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut libraries = state.libraries.lock().unwrap();
        let lib = libraries.get(&tab)?;
        if !lib.originals.contains_key(&root) || !root.to_lowercase().ends_with(".tex") {
            return Ok(None);
        }
        let source = lib.directory.join(&root);
        let file = source.with_extension("pdf");
        if !file.is_file()
            || file.symlink_metadata().map_err(error)?.is_symlink()
            || !file
                .canonicalize()
                .map_err(error)?
                .starts_with(&lib.directory)
        {
            return Ok(None);
        }
        let stamp = output::stamp(&file);
        let unchanged = stamp.is_some() && stamp == known;
        if unchanged && known_sync_id.is_none_or(|id| state.maps.get(id).is_some()) {
            return Ok(Some((None, None, stamp)));
        }
        if file.metadata().map_err(error)?.len() > 45_000_000 {
            return Ok(None);
        }
        let bytes = if unchanged {
            None
        } else {
            let data = fs::read(&file).map_err(error)?;
            if !data.starts_with(b"%PDF-") {
                return Ok(None);
            }
            Some(STANDARD.encode(data))
        };
        let map = stamp
            .as_ref()
            .and_then(|revision| {
                let cache = app.path().app_cache_dir().ok()?.join("synctex-v1");
                synctex::Map::cached(&cache, &lib.directory, &root, revision, &lib.originals)
            })
            .or_else(|| synctex::Map::read(&lib.directory, &source, &lib.originals));
        Ok(Some((bytes, state.maps.register(map), stamp)))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
fn format_tex(source: String) -> String {
    format::format(&source, 4)
}
#[tauri::command]
fn stop_compile(state: tauri::State<'_, State>, job_id: u64) {
    state.jobs.stop(job_id)
}

// XeTeX can return success even when a legacy font has dropped every
// Vietnamese tone mark. Keep the PDF, but surface the loss in Visual.
fn vietnamese_warnings(log: &Path) -> Vec<String> {
    use std::io::{BufRead, BufReader};
    let Ok(file) = fs::File::open(log) else {
        return vec![];
    };
    let mut missing = String::new();
    for line in BufReader::new(file)
        .split(b'\n')
        .map_while(std::result::Result::ok)
    {
        let Some(rest) = line.strip_prefix(b"Missing character: There is no ") else {
            continue;
        };
        let Some(ch) = std::str::from_utf8(rest)
            .ok()
            .and_then(|s| s.chars().next())
        else {
            continue;
        };
        if matches!(
            ch,
            'Ạ'..='ỹ' | 'Đ' | 'đ' | 'Ơ' | 'ơ' | 'Ư' | 'ư' | 'Ă' | 'ă'
        ) && !missing.contains(ch)
        {
            missing.push(ch);
            if missing.chars().count() == 12 {
                break;
            }
        }
    }
    if missing.is_empty() {
        return vec![];
    }
    vec![format!(
        "Missing Vietnamese characters: {missing}\nTry pdfLaTeX for vietnam, vntex or T5. For fontspec, use XeLaTeX or LuaLaTeX with a font that supports Vietnamese."
    )]
}

// With openin_any=p LuaTeX also checks the absolute paths returned by
// kpathsea for packages and Unicode data. Permit the read-only MacTeX
// distribution, never a path supplied by the project.
#[cfg(target_os = "macos")]
fn mactex_dist(bin: &Path) -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let dist = bin
        .parent()?
        .parent()?
        .join("texmf-dist")
        .canonicalize()
        .ok()?;
    let meta = dist.metadata().ok()?;
    (dist.starts_with("/usr/local/texlive")
        && dist.ends_with("texmf-dist")
        && meta.is_dir()
        && meta.uid() == 0
        && meta.mode() & 0o022 == 0)
        .then_some(dist)
}

fn build(
    lib: &Library,
    files: &Files,
    root: &str,
    engine: &str,
    stop: &AtomicBool,
) -> Result<build_cache::Product> {
    if !matches!(engine, "xelatex" | "pdflatex" | "lualatex") {
        return Err("Unknown TeX engine.".into());
    }
    if !safe(root) || !root.to_lowercase().ends_with(".tex") || !files.contains_key(root) {
        return Err("Select a .tex file with a standard filename.".into());
    }
    let bin = tex::for_engine(engine)?;
    let mut paths = vec![];
    if lib.folder {
        collect(&lib.directory, &lib.directory, &mut paths, &mut 5000)?;
        let pdf = Path::new(root).with_extension("pdf");
        paths.retain(|name| !files.contains_key(&relative(name)) && name != &pdf);
        for name in &paths {
            if stop.load(Ordering::Acquire) {
                return Err("Compilation stopped.".into());
            }
            let origin = lib.directory.join(name);
            if origin.canonicalize().map_err(error)? != origin {
                return Err(format!("Project path changed: {}", name.display()));
            }
        }
    }
    if stop.load(Ordering::Acquire) {
        return Err("Compilation stopped.".into());
    }
    let inputs = build_cache::Inputs::read(lib, root, engine, &bin, &paths);
    let prior = inputs.as_ref().and_then(|key| lib.builds.get(key));
    if let Some(hit) = prior.as_ref().filter(|e| e.unchanged(files)) {
        return Ok(hit.result.clone());
    }

    let seed = prior.as_ref().and_then(|e| e.seed(files));
    let started = Instant::now();
    let run = |seed: Option<&build_cache::Aux>| -> Result<_> {
        let tmp = tempfile::tempdir().map_err(error)?;
        let dir = tmp.path();
        // No user latexmkrc or compilation in the original folder.
        for name in &paths {
            let origin = lib.directory.join(name);
            if origin.canonicalize().map_err(error)? != origin {
                return Err(format!("Project path changed: {}", name.display()));
            }
            let dest = dir.join(name);
            fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
            assets::stage(&origin, &dest, stop)
                .map_err(|reason| format!("{}: {reason}", name.display()))?;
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
        if let Some(aux) = seed {
            aux.restore(&main)?;
        }
        let quick = seed.is_some() && engine == "pdflatex";
        run_engine(dir, &main, engine, &bin, quick, stop, started)?;
        let aux = build_cache::Aux::read(&main);
        if quick && !seed.is_some_and(|prior| prior.stable(&aux, &main)) {
            // Changed labels, a bibliography, additional outputs or a request for
            // another pass require the usual latexmk dependency resolution.
            return Err("Full build required.".to_owned());
        }
        let pdf = main.with_extension("pdf");
        Ok((
            (
                fs::read(pdf).map_err(error)?,
                vietnamese_warnings(&main.with_extension("log")),
                synctex::Map::read(dir, &main, files),
            ),
            aux,
        ))
    };
    // A stale auxiliary file can break a perfectly valid revised document.
    // Retry once in an empty directory, never after cancellation or timeout.
    let (result, aux) = match run(seed) {
        Err(e)
            if seed.is_some() && !stop.load(Ordering::Acquire) && e != "Compilation timed out." =>
        {
            run(None)?
        }
        attempt => attempt?,
    };
    if let Some(inputs) = inputs {
        if !stop.load(Ordering::Acquire)
            && build_cache::Inputs::read(lib, root, engine, &bin, &paths).as_ref() == Some(&inputs)
        {
            lib.builds.put(inputs, files, &result, aux);
        }
    }
    Ok(result)
}
fn run_engine(
    dir: &Path,
    main: &Path,
    engine: &str,
    bin: &Path,
    quick: bool,
    stop: &AtomicBool,
    start: Instant,
) -> Result<()> {
    #[cfg(unix)]
    use std::os::unix::process::CommandExt;
    #[cfg(unix)]
    use std::process::Command;
    use std::process::Stdio;
    let mode = match engine {
        "xelatex" => "-pdfxe",
        "lualatex" => "-pdflua",
        "pdflatex" => "-pdf",
        _ => return Err("Unknown TeX engine.".into()),
    };
    let tool = if quick { engine } else { "latexmk" };
    let log = dir.join(".build-log");
    let output = fs::File::create(&log).map_err(error)?;
    #[cfg(windows)]
    let mut command = win::tex(tool, dir, bin)?;
    #[cfg(unix)]
    let mut command = Command::new(bin.join(tool));
    #[cfg(unix)]
    command
        .current_dir(main.parent().unwrap())
        .process_group(0)
        .env_clear()
        .env(
            "PATH",
            std::env::join_paths([
                bin,
                Path::new("/opt/homebrew/bin"),
                Path::new("/usr/local/bin"),
                Path::new("/usr/bin"),
                Path::new("/bin"),
            ])
            .map_err(error)?,
        );
    command
        .current_dir(main.parent().unwrap())
        .env("HOME", dir)
        .env("TMPDIR", dir)
        .env("openin_any", "p")
        .env("openout_any", "p")
        .env("shell_escape", "f");
    #[cfg(target_os = "macos")]
    if engine == "lualatex" {
        if let Some(dist) = mactex_dist(bin) {
            // latexmk overwrites the unqualified TEXMFOUTPUT with its aux dir.
            command.env("TEXMFOUTPUT_lualatex", dist);
        }
    }
    if stop.load(Ordering::Acquire) {
        return Err("Compilation stopped.".into());
    }
    if quick {
        command.arg("-recorder");
    } else {
        command.args(["-norc", mode]);
    }
    let mut child = command
        .args([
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
            #[cfg(windows)]
            return "Could not start latexmk. Check your TeX Live installation.".to_string();
            #[cfg(not(windows))]
            "Install MacTeX with latexmk to compile PDFs. You can still edit and save.".to_string()
        })?;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(error)? {
            break status;
        }
        if stop.load(Ordering::Acquire) || start.elapsed() > Duration::from_secs(120) {
            // This command owns a private process group including TeX and bibliography tools.
            #[cfg(windows)]
            win::stop(&mut child);
            #[cfg(unix)]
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
        std::thread::sleep(Duration::from_millis(10));
    };
    let pdf = main.with_extension("pdf");
    if !status.success() || !pdf.symlink_metadata().is_ok_and(|m| m.is_file()) {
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
    Ok(())
}

#[tauri::command]
async fn compile(
    app: AppHandle,
    job_id: u64,
    files: Files,
    root: String,
    engine: String,
    tab: Option<PathBuf>,
    dirty: bool,
    clean: Option<bool>,
) -> Result<(
    String,
    Vec<String>,
    Option<u64>,
    Option<String>,
    Option<String>,
    Option<String>,
)> {
    let state = app.state::<State>();
    let job = state.jobs.start(job_id, tab.clone())?;
    // Reserve the destination before queuing CPU work. Two workers may start
    // in a different order, even for a single window.
    if let Some(ref key) = tab {
        let mut libraries = state.libraries.lock().unwrap();
        let lib = libraries.get(key)?;
        job.target(lib.directory.join(&root).with_extension("pdf"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        job.check()?;
        // Never hold a library or job lock while latexmk runs.
        let (library, output) = if let Some(ref key) = tab {
            let mut libraries = state.libraries.lock().unwrap();
            let lib = libraries.get(key)?;
            job.check()?;
            if clean.unwrap_or(false) {
                lib.builds.forget(&root);
            }
            (
                Library {
                    directory: lib.directory.clone(),
                    builds: lib.builds.clone(),
                    folder: lib.folder,
                    ..Library::default()
                },
                Some(output::Output::prepare(lib, &root, dirty)),
            )
        } else {
            (Library::default(), None)
        };
        let (bytes, warnings, map) = build(&library, &files, &root, &engine, &job.stop)?;
        let mut libraries = state.libraries.lock().unwrap();
        job.check()?;
        let (saved, problem) = match output.map(|plan| plan.and_then(|p| p.write(&bytes))) {
            Some(Ok(name)) => {
                if let Some(key) = tab.as_deref().filter(|_| library.folder) {
                    if let Ok(lib) = libraries.get(key) {
                        lib.index.track(&lib.directory, &name);
                    }
                }
                (Some(name), None)
            }
            Some(Err(e)) => (None, Some(format!("Preview only. Could not save PDF. {e}"))),
            None => (None, None),
        };
        let stamp = saved
            .as_ref()
            .and_then(|name| output::stamp(&library.directory.join(name)));
        drop(libraries);
        if let (Some(data), Some(revision), Ok(cache)) = (&map, &stamp, app.path().app_cache_dir())
        {
            data.cache(
                &cache.join("synctex-v1"),
                &library.directory.join(&root),
                revision,
            );
        }
        Ok((
            STANDARD.encode(bytes),
            warnings,
            state.maps.register(map),
            saved,
            problem,
            stamp,
        ))
    })
    .await
    .map_err(error)?
}
fn main() {
    tauri::Builder::default()
        .manage(State::default())
        .setup(|app| {
            tex::setup(app.handle());
            use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                window.with_webview(|webview| {
                    extern "C" {
                        fn yeet_install_pinch(view: *mut std::ffi::c_void);
                    }
                    // SAFETY: Tauri lends a live WKWebView on the UI thread.
                    // AppKit owns the recognizer for the lifetime of this view.
                    unsafe { yeet_install_pinch(webview.inner()) };
                })?;
            }
            #[cfg(windows)]
            if let Some(path) = std::env::args_os()
                .nth(1)
                .map(PathBuf::from)
                .filter(|p| p.is_dir() || (p.is_file() && source(p)))
            {
                *app.state::<State>().pending.lock().unwrap() = Some(path);
            }
            let menu = Menu::default(app.handle())?;
            let items = menu.items()?;
            #[cfg(target_os = "macos")]
            if let Some(application) = items.first().and_then(|item| item.as_submenu()) {
                // The native Quit item sends terminate: before the webview can
                // finish saving. Route it through the normal window close request.
                if let Some(last) = application.items()?.len().checked_sub(1) {
                    application.remove_at(last)?;
                    application.append(&MenuItem::with_id(
                        app,
                        "yeet.quit",
                        "Quit Yeet",
                        true,
                        Some("CmdOrCtrl+Q"),
                    )?)?;
                }
            }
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
            let file_index = usize::from(cfg!(target_os = "macos"));
            if let Some(file) = items.get(file_index).and_then(|m| m.as_submenu()) {
                // Give Cmd-W to the active tab. The window close button still
                // checks every open draft before leaving the app.
                file.remove_at(0)?;
                #[cfg(windows)]
                file.remove_at(file.items()?.len() - 1)?;
                file.append(&MenuItem::with_id(
                    app,
                    "yeet.close",
                    "Close Tab",
                    true,
                    Some("CmdOrCtrl+W"),
                )?)?;
                #[cfg(windows)]
                {
                    // Route Quit through the same pending-draft check as window close.
                    file.append(&PredefinedMenuItem::separator(app)?)?;
                    file.append(&MenuItem::with_id(
                        app,
                        "yeet.quit",
                        "Exit",
                        true,
                        None::<&str>,
                    )?)?;
                }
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
                let export =
                    MenuItem::with_id(app, "yeet.exportPdf", "Export PDF…", false, None::<&str>)?;
                file.insert(&export, 5)?;
                app.manage(export);
                file.insert(&PredefinedMenuItem::separator(app)?, 6)?;
            }
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "yeet.quit" {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.close();
                }
            } else if let Some(action) = event.id().as_ref().strip_prefix("yeet.") {
                let _ = app.emit("yeet-menu", action.to_owned());
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            mac_symbols::studio_symbols,
            mac_symbols::editor_fonts,
            tex::tex_distributions,
            tex::open_tex_install,
            open_project,
            session::save_session,
            session::restore_session,
            projects::recent_projects,
            projects::delete_project,
            tree::sync_tree,
            projects::pick_destination,
            projects::clear_destination,
            projects::create_project,
            projects::create_item,
            items::change_items,
            items::save_references,
            projects::close_project,
            projects::read_media,
            versions::disk_change,
            versions::review_version,
            save_project,
            enable_pdf_export,
            save_pdf,
            format_tex,
            last_pdf,
            synctex::source_at,
            synctex::pdf_at,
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
        let (pdf, _, _) = build(
            &lib,
            &lib.originals,
            "main.tex",
            "xelatex",
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        assert_eq!(fs::metadata(&raw).unwrap().len(), 197_303_085);
        assert!(!dir.join("main.pdf").exists());
        output::Output::prepare(&lib, "main.tex", false)
            .unwrap()
            .write(&pdf)
            .unwrap();
        assert_eq!(fs::read(dir.join("main.pdf")).unwrap(), pdf);
        assert!(!dir.join("chapter.pdf").exists());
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
        let (bytes, _, _) = build(
            &Library::default(),
            &files,
            "main.tex",
            "xelatex",
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
    }

    #[test]
    #[ignore = "requires MacTeX"]
    fn lualatex_loads_unicode_fonts() {
        let files = Files::from([(
            "main.tex".into(),
            r"\documentclass{article}\usepackage{fontspec}\begin{document}Cửa 1, bạn chọn\end{document}".into(),
        )]);
        let (pdf, warnings, _) = build(
            &Library::default(),
            &files,
            "main.tex",
            "lualatex",
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        assert!(warnings.is_empty());
    }

    #[test]
    #[ignore = "requires MacTeX"]
    fn vietnamese_pdf_and_missing_glyphs() {
        let files = Files::from([(
            "main.tex".into(),
            r"\documentclass{article}\usepackage[utf8]{vietnam}\begin{document}Cửa 1, bạn chọn\end{document}".into(),
        )]);
        for engine in ["pdflatex", "xelatex"] {
            let (pdf, warnings, _) = build(
                &Library::default(),
                &files,
                "main.tex",
                engine,
                &AtomicBool::new(false),
            )
            .unwrap();
            assert!(pdf.starts_with(b"%PDF-"));
            if engine == "pdflatex" {
                assert!(warnings.is_empty());
            } else {
                assert!(warnings.iter().any(|warning| warning.contains('ử')));
            }
        }
    }
}
