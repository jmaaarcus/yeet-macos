use crate::{atomic, error, Result};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{OnceLock, RwLock},
};
use tauri::{AppHandle, Manager};

const TOOLS: [&str; 12] = [
    "latex",
    "pdflatex",
    "lualatex",
    "dvips",
    "dvipdfm",
    "dvipdfmx",
    "bibtex",
    "bibtex8",
    "biber",
    "makeindex",
    "platex",
    "xelatex",
];

static PREFERENCE: OnceLock<PathBuf> = OnceLock::new();
static ACTIVE: RwLock<Option<PathBuf>> = RwLock::new(None);

pub fn setup(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = PREFERENCE.set(dir.join("latex-distribution.json"));
    }
}

fn executable(bin: &Path, name: &str) -> bool {
    let file = bin.join(format!("{name}{}", env::consts::EXE_SUFFIX));
    let Ok(meta) = file.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    meta.is_file()
}

fn candidates() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(unix)]
    dirs.push(PathBuf::from("/Library/TeX/texbin"));
    if let Some(path) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&path).filter(|p| p.is_absolute()));
    }
    #[cfg(unix)]
    let root = PathBuf::from("/usr/local/texlive");
    #[cfg(windows)]
    let root =
        PathBuf::from(env::var_os("SystemDrive").unwrap_or_else(|| "C:".into())).join(r"\texlive");
    let mut years: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|d| d.path().join("bin"))
        .collect();
    years.sort_unstable();
    for bin in years.into_iter().rev() {
        #[cfg(windows)]
        dirs.extend([bin.join("windows"), bin.join("win32")]);
        #[cfg(unix)]
        dirs.extend(
            fs::read_dir(bin)
                .into_iter()
                .flatten()
                .flatten()
                .filter(|d| d.file_name().to_string_lossy().ends_with("-darwin"))
                .map(|d| d.path()),
        );
    }
    #[cfg(unix)]
    dirs.extend(["/usr/local/bin".into(), "/opt/homebrew/bin".into()]);
    #[cfg(windows)]
    for key in ["ProgramFiles", "LOCALAPPDATA"] {
        if let Some(base) = env::var_os(key) {
            let mut dir = PathBuf::from(base);
            if key == "LOCALAPPDATA" {
                dir.push("Programs");
            }
            dirs.push(dir.join(r"MiKTeX\miktex\bin\x64"));
        }
    }
    dirs
}

fn installations(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut bins = vec![];
    for path in paths {
        if !path.is_absolute() {
            continue;
        }
        let Ok(bin) = path.canonicalize() else {
            continue;
        };
        #[cfg(windows)]
        let bin = dunce::simplified(&bin).to_owned();
        if !bins.contains(&bin)
            && ["latex", "pdflatex", "lualatex", "xelatex", "platex"]
                .iter()
                .any(|tool| executable(&bin, tool))
        {
            bins.push(bin);
        }
    }
    bins
}

fn preferred(bins: &[PathBuf]) -> Option<PathBuf> {
    let saved = PREFERENCE
        .get()
        .and_then(|p| fs::read(p).ok())
        .and_then(|bytes| serde_json::from_slice::<PathBuf>(&bytes).ok());
    // A saved value or IPC argument can only select a discovered installation.
    saved
        .filter(|p| bins.contains(p))
        .or_else(|| bins.iter().find(|p| executable(p, "latexmk")).cloned())
        .or_else(|| bins.first().cloned())
}

pub fn active() -> Result<PathBuf> {
    if let Some(bin) = ACTIVE.read().unwrap().as_ref().filter(|bin| bin.is_dir()) {
        return Ok(bin.clone());
    }
    let mut active = ACTIVE.write().unwrap();
    *active = preferred(&installations(candidates()));
    active
        .clone()
        .ok_or_else(|| "No LaTeX distribution found. Open Settings to install one.".into())
}

pub fn for_engine(engine: &str) -> Result<PathBuf> {
    let bin = active()?;
    for tool in ["latexmk", engine] {
        if !executable(&bin, tool) {
            return Err(format!(
                "The selected LaTeX distribution does not include {tool}. Check Settings."
            ));
        }
    }
    Ok(bin)
}

#[tauri::command]
pub async fn tex_distributions(select: Option<PathBuf>) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let bins = installations(candidates());
        let mut current = ACTIVE.write().unwrap();
        if let Some(path) = select {
            if !bins.contains(&path) {
                return Err("This distribution is no longer available.".into());
            }
            let preference = PREFERENCE.get().ok_or("Cannot save the distribution.")?;
            fs::create_dir_all(preference.parent().unwrap()).map_err(error)?;
            atomic(preference, &serde_json::to_vec(&path).map_err(error)?, None)?;
            *current = Some(path);
        } else {
            *current = preferred(&bins);
        }
        let tools: Vec<_> = TOOLS
            .into_iter()
            .filter(|name| current.as_ref().is_some_and(|bin| executable(bin, name)))
            .collect();
        Ok(json!({"options":bins, "selected": *current, "tools":tools}))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn open_tex_install() -> Result<()> {
    use std::process::Command;
    #[cfg(unix)]
    let status = Command::new("/usr/bin/open")
        .arg("https://tug.org/mactex/")
        .status();
    #[cfg(windows)]
    let status = {
        use std::os::windows::process::CommandExt;
        let system = PathBuf::from(env::var_os("SystemRoot").ok_or("Missing Windows directory.")?);
        Command::new(system.join("System32/rundll32.exe"))
            .args([
                "url.dll,FileProtocolHandler",
                "https://tug.org/texlive/windows.html",
            ])
            .creation_flags(0x08000000)
            .status()
    };
    if status.map_err(error)?.success() {
        Ok(())
    } else {
        Err("Could not open the download page.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn detects_distinct_installations_and_checks_each_executable() {
        let temp = tempfile::tempdir().unwrap();
        let a = temp.path().join("first");
        let b = temp.path().join("other");
        for dir in [&a, &b] {
            fs::create_dir(dir).unwrap();
        }
        for (dir, name) in [(&a, "pdflatex"), (&b, "xelatex"), (&b, "latexmk")] {
            let file = dir.join(format!("{name}{}", env::consts::EXE_SUFFIX));
            fs::write(&file, "").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert!(!executable(dir, name));
                fs::set_permissions(file, fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        let bins = installations(vec![a.clone(), a.clone(), temp.path().to_owned(), b]);
        assert_eq!(bins.len(), 2);
        assert_eq!(preferred(&bins).as_ref(), bins.last());
        assert!(executable(&a, "pdflatex") && !executable(&a, "biber"));
        assert!(preferred(&[]).is_none());
    }
}
