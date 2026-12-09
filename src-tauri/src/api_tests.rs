use super::*;
use std::sync::Mutex;

static ENV_LOCK: Mutex<()> = Mutex::new(());

#[test]
fn test_auto_detect_mock() {
    let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("USE_MOCK", "true");
    assert_eq!(ApiMode::from_env(), ApiMode::Mock);
}

#[test]
fn test_auto_detect_direct() {
    let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("USE_MOCK", "");
    std::env::set_var("RGAPI_KEY", "RGAPI-test-key-12345");
    std::env::set_var("RIOT_REGION", "asia");
    std::env::set_var("RIOT_PLATFORM", "kr");
    if let ApiMode::Direct { api_key, region, platform } = ApiMode::from_env() {
        assert_eq!(api_key, "RGAPI-test-key-12345");
        assert_eq!(region, "asia");
        assert_eq!(platform, "kr");
    } else {
        panic!("Expected Direct mode");
    }
}
