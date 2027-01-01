// A PDF owns one map. Keep compressed data only, never a project build tree.
// Source paths from SyncTeX are labels, not paths to open on the user's Mac.
use crate::{Files, State};
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Maps(Mutex<VecDeque<(u64, Arc<Map>)>>);
impl Maps {
    pub fn register(&self, map: Option<Map>) -> Option<u64> {
        let map = map?;
        let mut maps = self.0.lock().ok()?;
        let id = maps.front().map_or(1, |(id, _)| id + 1);
        maps.push_front((id, Arc::new(map)));
        maps.truncate(6);
        Some(id)
    }

    fn get(&self, id: u64) -> Option<Arc<Map>> {
        self.0
            .lock()
            .ok()?
            .iter()
            .find(|(key, _)| *key == id)
            .map(|(_, m)| m.clone())
    }
}

pub struct Map {
    data: Vec<u8>,
    base: PathBuf,
    cwd: PathBuf,
    files: HashSet<String>,
}

impl Map {
    pub fn read(base: &Path, main: &Path, files: &Files) -> Option<Self> {
        let path = main.with_extension("synctex.gz");
        let meta = path.symlink_metadata().ok()?;
        if !meta.is_file() || meta.len() > 16_000_000 || meta.len() == 0 {
            return None;
        }
        let base = base.canonicalize().ok()?;
        let cwd = main.parent()?.canonicalize().ok()?;
        if !cwd.starts_with(&base) {
            return None;
        }
        let data = fs::read(path).ok()?;
        if !data.starts_with(&[31, 139]) {
            return None;
        }
        Some(Self {
            data,
            base,
            cwd,
            files: files
                .keys()
                .filter(|f| f.to_lowercase().ends_with(".tex"))
                .cloned()
                .collect(),
        })
    }

    fn query(&self, args: &[&str]) -> Option<String> {
        let dir = tempfile::tempdir().ok()?;
        fs::write(dir.path().join("output.synctex.gz"), &self.data).ok()?;
        #[cfg(windows)]
        let mut command = crate::win::tex("synctex", dir.path()).ok()?;
        #[cfg(unix)]
        let mut command = {
            use std::os::unix::process::CommandExt;
            let mut command = Command::new("/usr/bin/sandbox-exec");
            command.current_dir(dir.path()).env_clear()
            .env("PATH", "/Library/TeX/texbin:/usr/bin:/bin")
            .env("HOME", dir.path())
            .args(["-p", r#"(version 1)(allow default)(deny network*)(deny file-write*)(deny file-read-data (subpath "/Users") (subpath "/Volumes"))"#,
                   "/Library/TeX/texbin/synctex"])
            ;
            // Limit work even for a corrupt sidecar from an imported folder.
            unsafe {
                command.pre_exec(|| {
                    let limit = libc::rlimit {
                        rlim_cur: 3,
                        rlim_max: 3,
                    };
                    if libc::setrlimit(libc::RLIMIT_CPU, &limit) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
            command
        };
        let mut child = command
            .current_dir(dir.path())
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        #[cfg(windows)]
        {
            let start = std::time::Instant::now();
            let mut output = child.stdout.take()?;
            let data = std::thread::spawn(move || {
                let mut out = Vec::new();
                (&mut output).take(1_048_576).read_to_end(&mut out).ok()?;
                String::from_utf8(out).ok()
            });
            while child.try_wait().ok()?.is_none() {
                if start.elapsed() > std::time::Duration::from_secs(4) {
                    crate::win::stop(&mut child);
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            return data.join().ok()?;
        }
        #[cfg(unix)]
        {
            let mut out = Vec::new();
            let read = child.stdout.take()?.take(1_048_576).read_to_end(&mut out);
            let _ = child.wait();
            read.ok()?;
            String::from_utf8(out).ok()
        }
    }

    fn source(&self, page: u32, x: f64, y: f64) -> Option<Value> {
        if page == 0 || page > 1_000_000 || ![x, y].iter().all(|v| (0.0..1e6).contains(v)) {
            return None;
        }
        let result = self.query(&["edit", "-o", &format!("{page}:{x:.3}:{y:.3}:output.pdf")])?;
        for hit in result.split("\nInput:").skip(1) {
            let mut lines = hit.lines();
            let path = self.cwd.join(lines.next()?);
            #[cfg(windows)]
            let (path, base) = (dunce::simplified(&path), dunce::simplified(&self.base));
            #[cfg(not(windows))]
            let base = &self.base;
            let line = lines.next()?.strip_prefix("Line:")?.parse::<u32>().ok()?;
            if line == 0 {
                continue;
            }
            if let Ok(file) = path.strip_prefix(base) {
                let normalized = file.components().collect::<PathBuf>();
                let name = crate::relative(&normalized);
                if self.files.contains(&name) {
                    return Some(json!({"file":name,"line":line}));
                }
            }
        }
        None
    }

    fn boxes(&self, file: &str, line: u32, column: u32) -> Option<Value> {
        if !self.files.contains(file) || line == 0 || column == 0 {
            return None;
        }
        let absolute = self.base.join(file);
        #[cfg(windows)]
        let absolute = dunce::simplified(&absolute);
        let input = format!("{line}:{column}:{}", crate::relative(&absolute));
        let result = self.query(&["view", "-i", &input, "-o", "output.pdf"])?;
        let boxes: Vec<_> = result
            .split("\nPage:")
            .skip(1)
            .filter_map(|s| {
                let page = s.lines().next()?.parse::<u32>().ok()?;
                let field = |prefix: &str| {
                    s.lines()
                        .find_map(|l| l.strip_prefix(prefix))?
                        .parse::<f64>()
                        .ok()
                        .filter(|v| v.is_finite())
                };
                let (x, h, v, w, height) = (
                    field("x:")?,
                    field("h:")?,
                    field("v:")?,
                    field("W:")?,
                    field("H:")?,
                );
                if page == 0 || w < 1. || height < 1. || v <= 0. {
                    return None;
                }
                Some(json!({"page":page,"x":x,"left":h,"top":v-height,"width":w,"height":height}))
            })
            .take(512)
            .collect();
        Some(Value::Array(boxes))
    }
}

#[tauri::command]
pub async fn source_at(app: AppHandle, id: u64, page: u32, x: f64, y: f64) -> Option<Value> {
    let map = app.state::<State>().maps.get(id)?;
    tauri::async_runtime::spawn_blocking(move || map.source(page, x, y))
        .await
        .ok()?
}

#[tauri::command]
pub async fn pdf_at(
    app: AppHandle,
    id: u64,
    file: String,
    line: u32,
    column: u32,
) -> Option<Value> {
    let map = app.state::<State>().maps.get(id)?;
    tauri::async_runtime::spawn_blocking(move || map.boxes(&file, line, column))
        .await
        .ok()?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{build, Library};
    use std::sync::atomic::AtomicBool;
    #[test]
    #[ignore = "requires MacTeX"]
    fn two_way_after_build_directory_is_gone() {
        for engine in ["pdflatex", "xelatex", "lualatex"] {
            let files = Files::from([
                (
                    "bài tập/main.tex".into(),
                    r"\documentclass{article}\begin{document}\input{ch/part}\end{document}".into(),
                ),
                (
                    "bài tập/ch/part.tex".into(),
                    "% Part\nIndependent text on the first page.\n\n\\newpage\nSecond page here.\n"
                        .into(),
                ),
                ("bài tập/other/part.tex".into(), "Unrelated".into()),
            ]);
            let (_, _, map) = build(
                &Library::default(),
                &files,
                "bài tập/main.tex",
                engine,
                &AtomicBool::new(false),
            )
            .unwrap();
            let map = map.expect("expected SyncTeX");
            assert!(!map.base.exists());
            assert!(map.boxes("../part.tex", 1, 1).is_none());
            for (line, page) in [(2, 1), (5, 2)] {
                let boxes = map.boxes("bài tập/ch/part.tex", line, 2).unwrap();
                let row = boxes
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|b| b["page"] == page)
                    .expect("pdf position");
                let hit = map
                    .source(
                        page,
                        row["x"].as_f64().unwrap() + 3.,
                        row["top"].as_f64().unwrap() + 5.,
                    )
                    .unwrap();
                assert_eq!(
                    hit,
                    json!({"file":"bài tập/ch/part.tex","line":line}),
                    "{engine}"
                );
            }
        }
    }
}
