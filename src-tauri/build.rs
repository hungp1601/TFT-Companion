fn main() {
    #[cfg(target_os = "macos")]
    compile_macos_scanner_lib();

    tauri_build::build()
}

#[cfg(target_os = "macos")]
fn compile_macos_scanner_lib() {
    use std::env;
    use std::path::PathBuf;
    use std::process::Command;

    println!("cargo:rerun-if-changed=macos-helper/AugmentScannerLib.swift");

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let obj_path = out_dir.join("AugmentScannerLib.o");
    let lib_path = out_dir.join("libaugment_scanner.a");

    let status = Command::new("swiftc")
        .args([
            "-O",
            "-parse-as-library",
            "-emit-object",
            "macos-helper/AugmentScannerLib.swift",
            "-o",
        ])
        .arg(&obj_path)
        .status()
        .expect("failed to invoke swiftc");
    assert!(status.success(), "swiftc failed to compile AugmentScannerLib.swift");

    let ar_status = Command::new("ar")
        .args(["rcs"])
        .arg(&lib_path)
        .arg(&obj_path)
        .status()
        .expect("failed to invoke ar");
    assert!(ar_status.success(), "ar failed to create libaugment_scanner.a");

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=augment_scanner");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-lib=framework=CoreGraphics");
    println!("cargo:rustc-link-lib=framework=ImageIO");
    println!("cargo:rustc-link-lib=framework=Vision");
    println!("cargo:rustc-link-lib=framework=ScreenCaptureKit");
    println!("cargo:rustc-link-lib=framework=AVFoundation");
    println!("cargo:rustc-link-lib=framework=CoreMedia");
    println!("cargo:rustc-link-lib=framework=CoreVideo");

    // Link macOS system Swift runtime
    if let Ok(output) = Command::new("xcrun").args(["--show-sdk-path"]).output() {
        let sdk = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !sdk.is_empty() {
            println!("cargo:rustc-link-search=native={}/usr/lib/swift", sdk);
        }
    }
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}
