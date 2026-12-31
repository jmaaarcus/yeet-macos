# Yeet for macOS

A free LaTeX editor for Mac. Write on the left and inspect a PDF or figure on the right. Open an existing folder or start from a template. Yeet keeps your source files in that folder.

[Download for Mac](https://github.com/jmaaarcus/yeet-releases/releases/latest) · [Release feed](https://github.com/jmaaarcus/yeet-releases)

## Using Yeet

- Requires macOS 13 or later on Apple silicon or Intel.
- Drag Yeet into Applications. No account or subscription is needed.
- Install MacTeX for PDF compilation. Yeet uses `latexmk` with XeLaTeX. You can edit, save and browse files without a TeX installation.
- Choose Compile or press ⌘ Return. Yeet builds in a temporary directory with shell escape disabled. Projects that depend on custom build scripts may require a separate build.
- Yeet uses private copy-on-write clones for project assets when the volume supports them. On other volumes, it makes temporary copies and checks available disk space. Large data files can stay alongside a manuscript.
- Open Files to browse source, PDFs and images. Outline navigates document sections. Compiling switches the preview back to the new PDF.
- Yeet checks for updates daily. You can also check in Settings and restart when ready.

## Development

Install Xcode Command Line Tools, Rust stable, Node.js 22.12+ and pnpm 10. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
pnpm test
cargo test --locked -p yeet
# With MacTeX installed, include the compilation tests
cargo test --locked -p yeet -- --include-ignored
pnpm build:mac
```

For a universal build, install both Rust targets with `rustup target add aarch64-apple-darwin x86_64-apple-darwin` and run `pnpm build:universal`.

## Distribution

The maintainer builds with `APPLE_SIGNING_IDENTITY` set to the Developer ID Application certificate name. Run `scripts/package-mac.sh` on the resulting bundle with `NOTARY_PROFILE` set to a notarytool keychain profile and `UPDATER_KEY` pointing to a private updater key outside this repository. Keep the password in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. A separate distribution uses its own key pair and feed in `src-tauri/tauri.conf.json`.

Upload the DMG, signed update archive, detached signature and checksums to the release repository. Publish the generated feed only after verifying the downloads.

The app icon uses the FileCode glyph from Phosphor Icons. See [Phosphor-LICENSE](./Phosphor-LICENSE).
