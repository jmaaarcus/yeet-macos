// A project owns its cache. Closing the tab releases the drafts and generated
// files. No process ever runs in, or writes into, a previous build directory.
use super::*;
use std::{collections::VecDeque, sync::Arc};

pub type Product = (Vec<u8>, Vec<String>, Option<synctex::Map>);
const LIMIT: usize = 32 * 1024 * 1024;
const ROOTS: usize = 6;
const AUX_LIMIT: usize = 2 * 1024 * 1024;

#[derive(Default, Clone)]
pub struct Cache(Arc<Mutex<VecDeque<Arc<Entry>>>>);

#[derive(PartialEq, Eq)]
pub struct Inputs {
    root: String,
    engine: String,
    bin: PathBuf,
    tools: Vec<(u64, std::time::SystemTime)>,
    assets: BTreeMap<PathBuf, String>,
}

impl Inputs {
    pub fn read(
        lib: &Library,
        root: &str,
        engine: &str,
        bin: &Path,
        paths: &[PathBuf],
    ) -> Option<Self> {
        let mut assets = BTreeMap::new();
        for path in paths {
            let origin = lib.directory.join(path);
            let stamp = output::stamp(&origin)?;
            assets.insert(path.clone(), stamp);
        }
        let mut tools = vec![];
        for tool in ["latexmk", engine] {
            let m = bin
                .join(format!("{tool}{}", std::env::consts::EXE_SUFFIX))
                .metadata()
                .ok()?;
            tools.push((m.len(), m.modified().ok()?));
        }
        Some(Self {
            root: root.into(),
            engine: engine.into(),
            bin: bin.to_owned(),
            tools,
            assets,
        })
    }
}

// Only restore bounded, regular TeX sidecars. Never reuse a PDF as a compiler
// input, a latexmk dependency database, executable files or user-defined paths.
#[derive(Default)]
pub struct Aux {
    files: Vec<(&'static str, Vec<u8>)>,
    direct: bool,
}
impl Aux {
    pub fn read(main: &Path) -> Self {
        let mut remaining = AUX_LIMIT;
        let mut files = vec![];
        for ext in ["aux", "toc", "out", "lot", "lof"] {
            let path = main.with_extension(ext);
            let Ok(m) = path.symlink_metadata() else {
                continue;
            };
            if !m.is_file() || m.len() > remaining as u64 {
                return Self::default();
            }
            let Ok(bytes) = fs::read(path) else {
                return Self::default();
            };
            if bytes.len() > remaining {
                return Self::default();
            }
            remaining -= bytes.len();
            files.push((ext, bytes));
        }
        let direct = files.iter().any(|(ext, _)| *ext == "aux") && ordinary_outputs(main);
        Self { files, direct }
    }

    pub fn stable(&self, next: &Self, main: &Path) -> bool {
        if !next.direct || self.files != next.files {
            return false;
        }
        let Ok(log) = fs::read(main.with_extension("log")) else {
            return false;
        };
        let log = String::from_utf8_lossy(&log).to_ascii_lowercase();
        ![
            "rerun to",
            "please rerun",
            "run biber",
            "run bibtex",
            "undefined references",
            "undefined citations",
            "may have changed",
            "no file ",
            "please (re)run",
        ]
        .iter()
        .any(|s| log.contains(s))
    }

    pub fn restore(&self, main: &Path) -> Result<()> {
        for (ext, content) in &self.files {
            fs::File::create_new(main.with_extension(ext))
                .and_then(|mut f| f.write_all(content))
                .map_err(error)?;
        }
        Ok(())
    }
}

// A single pdfLaTeX pass is sufficient only if the recorder confirms that
// *all* side effects are known. Delegate multi-tool builds to latexmk.
fn ordinary_outputs(main: &Path) -> bool {
    let Some(base) = main.file_stem().and_then(|x| x.to_str()) else {
        return false;
    };
    let Ok(fls) = fs::read_to_string(main.with_extension("fls")) else {
        return false;
    };
    let mut pdf = false;
    for line in fls.lines() {
        if line.starts_with("INPUT ") && line.ends_with(".bbl") {
            return false;
        }
        let Some(name) = line.strip_prefix("OUTPUT ") else {
            continue;
        };
        let Some(suffix) = name.trim_start_matches("./").strip_prefix(base) else {
            return false;
        };
        match suffix {
            ".log" | ".aux" | ".toc" | ".out" | ".lof" | ".lot" | ".synctex.gz" => (),
            ".pdf" | ".xdv" => pdf = true,
            _ => return false,
        }
    }
    pdf
}

pub struct Entry {
    inputs: Inputs,
    sources: Files,
    pub result: Product,
    pub aux: Aux,
    bytes: usize,
}

impl Entry {
    pub fn unchanged(&self, files: &Files) -> bool {
        self.sources == *files
    }

    pub fn seed(&self, files: &Files) -> Option<&Aux> {
        let root = &self.inputs.root;
        let before = self.sources.get(root)?.split_once(r"\begin{document}")?.0;
        let after = files.get(root)?.split_once(r"\begin{document}")?.0;
        if !self.aux.direct
            || before != after
            || self.aux.files.is_empty()
            || self.sources.keys().ne(files.keys())
            || self
                .sources
                .iter()
                .any(|(name, text)| !name.ends_with(".tex") && files.get(name) != Some(text))
        {
            return None;
        }
        Some(&self.aux)
    }
}

impl Cache {
    pub fn forget(&self, root: &str) {
        self.0.lock().unwrap().retain(|e| e.inputs.root != root);
    }

    pub fn get(&self, inputs: &Inputs) -> Option<Arc<Entry>> {
        let mut list = self.0.lock().unwrap();
        let at = list.iter().position(|e| e.inputs == *inputs)?;
        let entry = list.remove(at)?;
        list.push_front(entry.clone());
        Some(entry)
    }
    pub fn put(&self, inputs: Inputs, files: &Files, result: &Product, aux: Aux) {
        let bytes = files.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>()
            + inputs
                .assets
                .iter()
                .map(|(k, v)| k.as_os_str().len() + v.len())
                .sum::<usize>()
            + result.0.len()
            + result.2.as_ref().map_or(0, synctex::Map::size)
            + aux.files.iter().map(|(_, v)| v.len()).sum::<usize>();
        if bytes > LIMIT || !result.0.starts_with(b"%PDF-") {
            return;
        }
        let entry = Arc::new(Entry {
            inputs,
            sources: files.clone(),
            result: result.clone(),
            aux,
            bytes,
        });
        let mut list = self.0.lock().unwrap();
        list.retain(|e| e.inputs.root != entry.inputs.root);
        list.push_front(entry);
        while list.len() > ROOTS || list.iter().map(|e| e.bytes).sum::<usize>() > LIMIT {
            list.pop_back();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_changed_labels_and_additional_tool_outputs() {
        let base = tempfile::tempdir().unwrap();
        let main = base.path().join("main.tex");
        let write = |ext: &str, bytes: &str| fs::write(main.with_extension(ext), bytes).unwrap();
        write("fls", "OUTPUT main.pdf\nOUTPUT main.aux\n");
        write("aux", "first");
        write("log", "success");
        let old = Aux::read(&main);
        assert!(old.stable(&Aux::read(&main), &main));
        write("aux", "second");
        assert!(!old.stable(&Aux::read(&main), &main));
        write("aux", "first");
        write("log", "Rerun to get cross-references right.");
        assert!(!old.stable(&Aux::read(&main), &main));
        write("fls", "INPUT main.bbl\nOUTPUT main.pdf\n");
        assert!(!ordinary_outputs(&main));
        write("fls", "OUTPUT main.pdf\nOUTPUT main.idx\n");
        assert!(!ordinary_outputs(&main));
    }

    #[test]
    #[ignore = "requires TeX Live"]
    fn reuse_and_invalidate() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().canonicalize().unwrap();
        fs::write(
            dir.join("main.tex"),
            r"\documentclass{article}\begin{document}\input{chapter}\input{data.txt}\end{document}",
        )
        .unwrap();
        fs::write(dir.join("chapter.tex"), "Hello.").unwrap();
        fs::write(dir.join("data.txt"), "One").unwrap();
        let (lib, _) = project(dir.clone()).unwrap();
        let stop = AtomicBool::new(false);
        let run = |files: &Files| build(&lib, files, "main.tex", "pdflatex", &stop);
        let mut files = lib.originals.clone();
        let first = run(&files).unwrap();
        let entry = lib.builds.0.lock().unwrap()[0].clone();
        let repeated = run(&files).unwrap();
        assert_eq!(first.0, repeated.0);
        assert!(repeated.2.is_some());
        assert!(Arc::ptr_eq(&entry, &lib.builds.0.lock().unwrap()[0]));
        files.insert("chapter.tex".into(), "Updated.".into());
        let edited = run(&files).unwrap();
        assert_ne!(first.0, edited.0);
        fs::write(dir.join("data.txt"), "A different input").unwrap();
        let changed = run(&files).unwrap();
        assert_ne!(changed.0, edited.0);
        stop.store(true, Ordering::Release);
        assert!(run(&files).is_err());
        stop.store(false, Ordering::Release);
        lib.builds.forget("main.tex");
        assert!(lib.builds.0.lock().unwrap().is_empty());
        fs::remove_file(dir.join("data.txt")).unwrap();
        assert!(run(&files).is_err());
        assert!(lib.builds.0.lock().unwrap().is_empty());
    }
}
