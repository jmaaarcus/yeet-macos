// A stop request belongs to one invocation, never the last process launched.
// Registration happens before dispatching blocking work so a quick Stop also
// reaches a job waiting for its project snapshot.
use super::*;
use std::sync::Arc;

#[derive(Default, Clone)]
pub struct Jobs(Arc<Mutex<BTreeMap<u64, Entry>>>);

struct Entry {
    tab: Option<PathBuf>,
    output: Option<PathBuf>,
    superseded: bool,
    stop: Arc<AtomicBool>,
}

pub struct Job {
    jobs: Jobs,
    id: u64,
    pub stop: Arc<AtomicBool>,
}

impl Jobs {
    pub fn start(&self, id: u64, tab: Option<PathBuf>) -> Result<Job> {
        let mut jobs = self.0.lock().unwrap();
        if jobs.contains_key(&id) {
            return Err("Duplicate compilation ID.".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        jobs.insert(
            id,
            Entry {
                tab,
                output: None,
                superseded: false,
                stop: stop.clone(),
            },
        );
        Ok(Job {
            jobs: self.clone(),
            id,
            stop,
        })
    }

    pub fn stop(&self, id: u64) {
        if let Some(job) = self.0.lock().unwrap().get(&id) {
            job.stop.store(true, Ordering::Release);
        }
    }

    pub fn running(&self, tab: &Path) -> bool {
        self.0
            .lock()
            .unwrap()
            .values()
            .any(|job| job.tab.as_deref() == Some(tab))
    }
}

impl Job {
    // Compare physical output paths, including a source opened both directly
    // and inside a folder. IDs increase in request order. An older run cannot
    // regain write permission after a newer run has completed or been stopped.
    pub fn target(&self, output: PathBuf) {
        let mut jobs = self.jobs.0.lock().unwrap();
        let mut superseded = false;
        for (&id, entry) in jobs.iter_mut() {
            if entry.output.as_ref() == Some(&output) {
                if id < self.id {
                    entry.superseded = true;
                } else if id > self.id {
                    superseded = true;
                }
            }
        }
        let entry = jobs.get_mut(&self.id).unwrap();
        entry.output = Some(output);
        entry.superseded = superseded;
    }

    pub fn check(&self) -> Result<()> {
        if self.stop.load(Ordering::Acquire) {
            return Err("Compilation stopped.".into());
        }
        if self.jobs.0.lock().unwrap()[&self.id].superseded {
            return Err("Compilation superseded.".into());
        }
        Ok(())
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        self.jobs.0.lock().unwrap().remove(&self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_is_scoped_and_finish_never_unblocks_an_older_writer() {
        let jobs = Jobs::default();
        let tab = PathBuf::from("/book");
        let one = jobs.start(1, Some(tab.clone())).unwrap();
        let two = jobs.start(2, Some(tab.clone())).unwrap();
        let three = jobs.start(3, Some("/other".into())).unwrap();
        one.target(tab.join("a.pdf"));
        two.target(tab.join("b.pdf"));
        three.target("/other/a.pdf".into());
        jobs.stop(2);
        assert!(two.check().is_err());
        one.check().unwrap();
        three.check().unwrap();
        drop(two);
        assert!(jobs.running(&tab));
        let latest = jobs.start(4, Some(tab.join("a.tex"))).unwrap();
        latest.target(tab.join("a.pdf"));
        latest.check().unwrap();
        drop(latest);
        assert!(one.check().is_err());
        assert!(!one.stop.load(Ordering::Acquire));
        drop(one);
        assert!(!jobs.running(&tab));
        three.check().unwrap();
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires MacTeX"]
fn parallel_latexmk_outputs_have_independent_lifetimes() {
    use std::sync::Barrier;
    let dir = tempfile::tempdir().unwrap();
    for name in ["first", "second"] {
        fs::write(
            dir.path().join(format!("{name}.tex")),
            format!(r"\documentclass{{article}}\begin{{document}}{name}\end{{document}}"),
        )
        .unwrap();
    }
    let (lib, _) = project(dir.path().to_owned()).unwrap();
    let jobs = Jobs::default();
    let ready = Barrier::new(2);
    std::thread::scope(|scope| {
        for (id, name) in [(1, "first.tex"), (2, "second.tex")] {
            let lib = &lib;
            let jobs = &jobs;
            let ready = &ready;
            scope.spawn(move || {
                let job = jobs.start(id, Some(lib.directory.clone())).unwrap();
                let path = lib.directory.join(name).with_extension("pdf");
                job.target(path.clone());
                let plan = output::Output::prepare(lib, name, false).unwrap();
                ready.wait();
                let (pdf, _, _) = build(lib, &lib.originals, name, "pdflatex", &job.stop).unwrap();
                job.check().unwrap();
                plan.write(&pdf).unwrap();
                assert_eq!(fs::read(&path).unwrap(), pdf);
                assert!(output::stamp(&path).is_some());
            });
        }
    });
    assert!(!jobs.running(&lib.directory));
    assert_ne!(
        fs::read(lib.directory.join("first.pdf")).unwrap(),
        fs::read(lib.directory.join("second.pdf")).unwrap()
    );
}
