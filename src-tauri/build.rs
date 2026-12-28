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

    let swift_files = [
        "macos-helper/Languages.swift",
        "macos-helper/ScannerShared.swift",
        "macos-helper/OcrWorker.swift",
        "macos-helper/AugmentScannerLib.swift",
        "macos-helper/BoardOcr.swift",
        "macos-helper/ShopOcr.swift",
        "macos-helper/MatchRecorder.swift",
        "macos-helper/ReplayRounds.swift",
        "macos-helper/DragGhost.swift",
        "macos-helper/ClipboardHelper.swift",
    ];
    for file in &swift_files {
        println!("cargo:rerun-if-changed={}", file);
    }
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");

    let target_arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => "arm64",
    };
    let min_macos = env::var("MACOSX_DEPLOYMENT_TARGET")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "13.0".to_string());
    let swift_target = format!("{}-apple-macosx{}", target_arch, min_macos);

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let obj_path = out_dir.join("AugmentScannerLib.o");
    let lib_path = out_dir.join("libaugment_scanner.a");

    let mut cmd = Command::new("swiftc");
    cmd.args([
        "-O",
        "-target",
        &swift_target,
        "-parse-as-library",
        "-whole-module-optimization",
        "-emit-object",
    ]);
    cmd.args(&swift_files);
    let status = cmd
        .arg("-o")
        .arg(&obj_path)
        .status()
        .expect("failed to invoke swiftc");
    assert!(status.success(), "swiftc failed to compile macos-helper Swift files");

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
    println!("cargo:rustc-link-lib=framework=AppKit");
    println!("cargo:rustc-link-lib=framework=CoreGraphics");
    println!("cargo:rustc-link-lib=framework=ImageIO");
    println!("cargo:rustc-link-lib=framework=Vision");
    println!("cargo:rustc-link-lib=framework=ScreenCaptureKit");
    println!("cargo:rustc-link-lib=framework=AVFoundation");
    println!("cargo:rustc-link-lib=framework=CoreMedia");
    println!("cargo:rustc-link-lib=framework=CoreVideo");
    println!("cargo:rustc-link-lib=framework=VideoToolbox");
    println!("cargo:rustc-link-lib=framework=WebKit");
    println!("cargo:rustc-link-lib=framework=QuartzCore");

    // Link macOS system Swift runtime & toolchain compatibility libraries (e.g. swiftCompatibility56)
    if let Ok(output) = Command::new("swiftc")
        .args(["-target", &swift_target, "-print-target-info"])
        .output()
    {
        if output.status.success() {
            let info = String::from_utf8_lossy(&output.stdout);
            if let Some(rest) = info.split("\"runtimeLibraryPaths\"").nth(1) {
                if let Some(array) = rest.split('[').nth(1).and_then(|s| s.split(']').next()) {
                    for part in array.split('"').filter(|s| s.starts_with('/')) {
                        if part != "/usr/lib/swift" && PathBuf::from(part).is_dir() {
                            println!("cargo:rustc-link-search=native={}", part);
                        }
                    }
                }
            }
        }
    }
    if let Ok(output) = Command::new("xcrun").args(["--show-sdk-path"]).output() {
        let sdk = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !sdk.is_empty() {
            println!("cargo:rustc-link-search=native={}/usr/lib/swift", sdk);
        }
    }
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}
