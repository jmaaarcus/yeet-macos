// format.rs — LaTeX source formatter (re-indent + whitespace tidy).
//
// Indentation follows structure, `indent` spaces per level:
//   - `\begin{env}` … `\end{env}` (except `document`, which stays flush)
//   - unbalanced braces spanning lines (`\newcommand{\x}{%` … `}`)
// A line that starts by closing (`\end{…}`, `}`) sits at the outer level.
// Verbatim-like environments are copied byte for byte. Also: trailing
// whitespace dropped, runs of blank lines collapsed to one, CRLF → LF, one
// final newline. Comments are re-indented but never parsed for structure;
// escaped `\{ \} \%` are text. Idempotent.

const VERBATIM: &[&str] = &[
    "verbatim",
    "verbatim*",
    "Verbatim",
    "BVerbatim",
    "lstlisting",
    "minted",
    "comment",
    "alltt",
    "filecontents",
    "filecontents*",
];
const FLUSH: &[&str] = &["document"];

/// Structure events on one line (+1 open, -1 close), and the verbatim
/// environment it enters, if any.
fn scan(line: &str) -> (Vec<i32>, Option<String>) {
    let b = line.as_bytes();
    let mut ev = Vec::new();
    let mut enters = None;
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => break, // comment: rest of line is not structure
            b'{' => {
                ev.push(1);
                i += 1;
            }
            b'}' => {
                ev.push(-1);
                i += 1;
            }
            b'\\' => {
                // command name (letters) or a single escaped character
                let start = i + 1;
                let mut j = start;
                while j < b.len() && b[j].is_ascii_alphabetic() {
                    j += 1;
                }
                if j == start {
                    i = (start + 1).min(b.len()); // \{ \} \% \\ …: text
                    continue;
                }
                let cmd = &line[start..j];
                if cmd == "begin" || cmd == "end" {
                    // \begin{name}: the braces are the argument, not structure
                    let mut k = j;
                    while k < b.len() && b[k] == b' ' {
                        k += 1;
                    }
                    if k < b.len() && b[k] == b'{' {
                        if let Some(close) = line[k + 1..].find('}') {
                            let name = line[k + 1..k + 1 + close].trim();
                            if !FLUSH.contains(&name) {
                                ev.push(if cmd == "begin" { 1 } else { -1 });
                            }
                            if cmd == "begin" && VERBATIM.contains(&name) {
                                enters = Some(name.to_string());
                                // the rest of the line is verbatim content
                                return (ev, enters);
                            }
                            i = k + 1 + close + 1;
                            continue;
                        }
                    }
                }
                i = j;
            }
            _ => i += 1,
        }
    }
    (ev, enters)
}

pub fn format(src: &str, indent: usize) -> String {
    let unit = " ".repeat(indent);
    let mut out = String::with_capacity(src.len() + src.len() / 8);
    let mut depth: i32 = 0;
    let mut verbatim: Option<String> = None;
    let mut blank = false;
    let mut started = false;
    for raw in src.lines() {
        let raw = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some(env) = &verbatim {
            out.push_str(raw); // byte for byte
            out.push('\n');
            if raw.contains(&format!("\\end{{{env}}}")) {
                verbatim = None;
                depth = (depth - 1).max(0);
            }
            started = true;
            blank = false;
            continue;
        }
        let t = raw.trim();
        if t.is_empty() {
            blank = started; // no blank lines at the very top
            continue;
        }
        if blank {
            out.push('\n');
            blank = false;
        }
        started = true;
        let (ev, enters) = scan(t);
        // indent = the lowest level reached before the line opens anything
        let mut cur = depth;
        let mut low = depth;
        for e in &ev {
            cur += e;
            low = low.min(cur);
        }
        for _ in 0..low.max(0) {
            out.push_str(&unit);
        }
        out.push_str(t);
        out.push('\n');
        depth = cur.max(0);
        verbatim = enters;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indents_environments_and_braces() {
        let src = "\\documentclass{article}\n\\newcommand{\\v}[1]{%\n\\mathbf{#1}\n}\n\\begin{document}\n\\section{A}\n\\begin{itemize}\n\\item one\n  \\begin{enumerate}\n\t\\item deep\n\\end{enumerate}\n\\end{itemize}\n\\end{document}\n";
        let want = "\\documentclass{article}\n\\newcommand{\\v}[1]{%\n    \\mathbf{#1}\n}\n\\begin{document}\n\\section{A}\n\\begin{itemize}\n    \\item one\n    \\begin{enumerate}\n        \\item deep\n    \\end{enumerate}\n\\end{itemize}\n\\end{document}\n";
        assert_eq!(format(src, 4), want);
        assert_eq!(format(want, 4), want, "idempotent");
    }

    #[test]
    fn verbatim_is_untouched_and_escapes_are_text() {
        let src = "\\begin{center}\n\\begin{verbatim}\n   keep  {  this\n\\end{verbatim}\n50\\% \\{ off\n} % brace in comment {\n\\end{center}\n";
        // the stray `}` closes nothing above depth 1 → it sits at level 0
        let out = format(src, 4);
        assert!(out.contains("\n   keep  {  this\n"), "{out}");
        assert!(out.contains("    50\\% \\{ off\n"), "{out}");
        assert!(out.ends_with("\\end{center}\n"), "{out}");
    }

    #[test]
    fn whitespace_tidy() {
        let src = "\n\na  \r\n\n\n\nb\t\n\n";
        assert_eq!(format(src, 4), "a\n\nb\n");
        assert_eq!(format("", 4), "");
    }

    #[test]
    fn closer_first_lines_dedent() {
        let src = "\\foo{\nx\n}{\ny\n}\n";
        assert_eq!(format(src, 2), "\\foo{\n  x\n}{\n  y\n}\n");
    }
}
