use super::*;

#[test]
fn test_recorder_status_and_path_safety() {
    let status = get_status();
    assert_eq!(status.supported, cfg!(target_os = "macos"));
    assert!(!status.replays_dir.is_empty());
    assert_eq!(quality_params(quality_to_code("lite")), (1280, 15, 1_000_000));
    assert_eq!(quality_params(quality_to_code("balanced")), (1280, 24, 1_800_000));
    assert_eq!(quality_params(quality_to_code("high")), (1600, 30, 2_800_000));
    assert!(ensure_inside_replays_dir("/etc/passwd").is_err());
    assert!(ensure_inside_replays_dir("../secret.mp4").is_err());
    let _ = list_replays();
}
