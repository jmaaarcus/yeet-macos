fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/symbols.m");
        println!("cargo:rerun-if-changed=src/pinch.m");
        cc::Build::new()
            .file("src/symbols.m")
            .file("src/pinch.m")
            .flag("-fobjc-arc")
            .compile("yeet_symbols");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=WebKit");
    }
    tauri_build::build();
}
