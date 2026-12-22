use super::*;
use crate::rate_limit::DEFAULT_RETRY_AFTER;
use std::sync::Mutex;
use std::time::Duration;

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

#[test]
fn debug_output_hides_the_api_key() {
    let mode = ApiMode::Direct {
        api_key: "RGAPI-secret".into(),
        region: "asia".into(),
        platform: "vn2".into(),
    };
    let text = format!("{:?}", mode);
    assert!(!text.contains("secret"), "{text}");
    assert!(text.contains("vn2"));
}

#[test]
fn retry_after_is_parsed_with_a_fallback() {
    assert_eq!(parse_retry_after(Some("7")), Duration::from_secs(7));
    assert_eq!(parse_retry_after(Some("0")), Duration::from_secs(1));
    assert_eq!(parse_retry_after(Some("soon")), DEFAULT_RETRY_AFTER);
    assert_eq!(parse_retry_after(None), DEFAULT_RETRY_AFTER);
}

/// Local server that answers each connection with the next status line + headers.
async fn serve(replies: Vec<&'static str>) -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counter = hits.clone();
    tokio::spawn(async move {
        for reply in replies {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let _ = sock.read(&mut buf).await;
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let msg = format!("HTTP/1.1 {reply}Content-Length: 2\r\nConnection: close\r\n\r\n[]");
            let _ = sock.write_all(msg.as_bytes()).await;
        }
    });
    (base, hits)
}

#[tokio::test]
async fn short_rate_limit_is_waited_out() {
    let (base, hits) = serve(vec!["429 Too Many Requests\r\nRetry-After: 1\r\n", "200 OK\r\n"]).await;
    let client = RiotApiClient::new(ApiMode::Mock);
    let resp = client.send_get(&base, None, None).await.unwrap();
    assert_eq!(resp.status().as_u16(), 200);
    assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 2);
}

#[tokio::test]
async fn long_rate_limit_fails_fast_without_more_requests() {
    let (base, hits) = serve(vec!["429 Too Many Requests\r\nRetry-After: 120\r\n", "200 OK\r\n"]).await;
    let client = RiotApiClient::new(ApiMode::Mock);
    assert!(client.send_get(&base, None, None).await.is_err());
    assert!(client.send_get(&base, None, None).await.is_err());
    assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
}
