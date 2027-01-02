# Yeet for macOS and Windows

A free LaTeX editor for Mac and Windows. Write on the left and inspect a PDF or figure on the right. Open an existing folder or start from a template. Yeet keeps your source files in that folder.

[Download Yeet](https://github.com/jmaaarcus/yeet-releases/releases/latest) · [Release feed](https://github.com/jmaaarcus/yeet-releases)

## Using Yeet

- On macOS 13 or later, open the universal disk image and drag Yeet to Applications. Install MacTeX for PDF compilation.
- On Windows 10/11 x64, run the per-user installer. Install TeX Live with latexmk and SyncTeX on PATH, then restart Yeet. Use Ctrl in place of ⌘ for shortcuts such as Ctrl+Enter to compile.
- You can edit, save and browse files without a TeX installation. No account or subscription is needed.
- Press ⌘F to find or ⌥⌘F to replace. Use Aa to match case, `*.` for regular expressions and ∞ to search all source files in the open project. Replace all updates drafts. Review the changes and press ⌘S to save.
- In Settings, choose the editor font and size. The LaTeX distribution list selects the tools for compilation and SyncTeX. If it shows Unavailable, click to open the installation instructions.
- Type a command prefix such as `\fra` for LaTeX suggestions. Choose with ↑ or ↓ and press Tab or Return to accept, or Escape to dismiss.
- Tab also recognizes commands defined with `\newcommand` in project sources. It enters existing arguments and steps out of matching delimiters, even after a file is reopened. Tab still indents ordinary text.
- Typing `\dfrac` inserts `\dfrac{}{}` with the cursor in the numerator. Tab moves to the denominator and then outside the fraction. Shift-Tab moves back.
- Yeet checks the text around the cursor before pairing delimiters. Typing `{` before an unmatched `}` reuses it. Typing `$` after `$a` closes the formula. Typing `\[` adds `\]`. Typing `\left[` adds `\right]`. Parentheses work the same way. Type `$$` to start display math. Yeet reuses closing dollars in the same paragraph. Use Tab to step over both closing dollars.
- Type `\begin` to browse environments. Type `pm` and press Tab or Return to insert a `pmatrix` block with the cursor inside. Typing the closing brace in `\begin{figure}` also adds `\end{figure}` and leaves the cursor beside the opener for options like `[ht]`. Press Return to move inside. Custom names work too.
- Open another project from Home or the File menu to add a tab. Switch projects with Control-Tab or Control-Shift-Tab. Each tab keeps its own draft, undo history and preview. Press ⌘ W to close the current tab. Quitting and reopening Yeet restores the remaining project folders and individual files in order, with the same tab selected. Home hides the tab bar. Opening a recent project or pressing Control-Tab brings your tabs back.
- The menu to the left of Compile starts on Auto for every new project. Auto detects the engine from the document, including its local classes and packages. Choose pdfLaTeX, XeLaTeX or LuaLaTeX to override it for all files in this folder. Yeet remembers this choice locally when you reopen the project.
- For Vietnamese text, Yeet can supply T5 encoding to pdfLaTeX and compose combining accents in the temporary build. These adjustments leave the source files untouched.
- Choose Compile or press ⌘ Return. Compile other documents in this folder or another tab while a build runs. Stop affects only the current document. Yeet builds in a temporary directory with shell escape disabled. Projects that depend on custom build scripts may require a separate build.
- Press ⇧⌘Return or Shift-click Compile to build the independent documents in this project. Yeet queues up to four workers per batch. Stop all cancels the remaining jobs. Check that documents which use another PDF as an input have their dependencies built first.
- Yeet keeps up to six successful builds within a 32 MiB cache per open project. A repeat can reuse the PDF and SyncTeX map. For a clean build, press ⌥⌘Return or Option-click Compile (Ctrl+Alt+Enter or Alt-click on Windows). Use this when changing external fonts or TeX packages, or when a document depends on the current time or random numbers.
- Yeet uses private copy-on-write clones for project assets when the volume supports them. On other volumes, it makes temporary copies and checks available disk space. Large data files can stay alongside a manuscript.
- A blue dot marks unsaved edits beside the file and on its project tab. Home removes entries for deleted project folders automatically. To manage a project, use its trash icon. Remove from Recents leaves the folder alone. Move to Trash moves the whole folder, including files hidden in Yeet. Save the project first.
- Files refreshes on focus and checks for external changes while the project is visible. When a file disappears, unsaved edits open as separate drafts. Renamed sources keep their edits when the filesystem preserves the file identity.
- Each project remembers the source file, any PDF or image opened in Visual, expanded and collapsed folders, and the scroll position in Files. These return when you switch tabs or reopen Yeet.
- Each source remembers its caret, selection and scroll position. PDF previews remember zoom and the exact reading position within a page. Opening the same PDF from Files or from its TeX source shares that position.
- Pinch with two fingers on the trackpad over a PDF or image to zoom around the pointer (10–400%). Above 100%, drag with the mouse or swipe with two fingers to pan in any direction. Choose Fit page in the footer to see the entire current page, or click the percentage to fit its width. Pinch over the LaTeX editor to resize the text independently for that tab.
- Double-click a file or folder in Files to rename it or choose another destination in Folder. Use ⌘-click to toggle items, Shift-click to select a range and ⌘Delete to move the selection to Trash. Save any affected drafts first.
- On moves within an open project, Yeet updates literal paths in commands such as \input, \include, \includegraphics, \graphicspath, \import and \addbibresource. Changes from Finder and File Explorer are applied when the project refreshes. The editor and the saved source are updated separately so unrelated draft edits stay unsaved. Check paths built from macros and ambiguous filenames manually.
- Opening a TeX source shows the matching PDF in Visual. A chapter without its own PDF uses its parent document. Opening a PDF or image directly leaves the editor on the current source. Compile returns Visual to the new PDF and saves it next to the compiled TeX file. Included chapters use their parent document’s PDF. A failed build leaves the previous PDF intact. Use File → Export PDF… to save a copy of the compiled PDF.
- Click a source line to find its place in Visual, or click the compiled PDF to reveal the source. Yeet caches SyncTeX maps locally by PDF revision and follows edits to existing lines in your draft. For PDFs without a map, it tries to match nearby words. Compile again for newly written passages or to create a map for older PDFs.
- If another app edits an open source, compare the two versions in Yeet. Use Disk loads the external changes for that file. Keep Yeet keeps your draft unsaved until you choose Save. Cancel leaves both versions untouched and asks again on Save or after another external change.
- In Settings, choose Light, Dark, or System to follow the system appearance. Yeet checks for updates daily. You can also check in Settings and restart when ready.

## Development

Install Rust stable, Node.js 22.12+ and pnpm 10. On macOS install Xcode Command Line Tools. On Windows use the MSVC toolchain, Visual Studio C++ Build Tools, Windows SDK and WebView2. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
pnpm test
cargo test --locked -p yeet
# With MacTeX installed, include the compilation tests
cargo test --locked -p yeet -- --include-ignored
# On macOS
pnpm build:mac
# On Windows x64
pnpm build:windows
```

For a universal build, install both Rust targets with `rustup target add aarch64-apple-darwin x86_64-apple-darwin` and run `pnpm build:universal`.

## Distribution

The maintainer builds with `APPLE_SIGNING_IDENTITY` set to the Developer ID Application certificate name. Run `scripts/package-mac.sh` on the resulting bundle with `NOTARY_PROFILE` set to a notarytool keychain profile and `UPDATER_KEY` pointing to a private updater key outside this repository. Keep the password in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. A separate distribution uses its own key pair and feed in `src-tauri/tauri.conf.json`.

Run the Windows x64 workflow on the same commit. It tests the Rust backend and checks that the NSIS installer launches a responsive Yeet window. Download the verified artifact, compare its SHA-256 with the workflow log and pass its directory to `scripts/package-windows.sh` on the signing Mac. This adds the Windows installer to the updater feed without sending private signing keys to CI.

Upload the DMG, Mac update archive, Windows installer, both detached updater signatures and checksums to the release repository. Publish the generated feed only after verifying the downloads.

The app icon uses the FileCode glyph from Phosphor Icons. See [Phosphor-LICENSE](./Phosphor-LICENSE).
