//! LAN collaboration transport.
//!
//! The desktop build hosts a tiny WebSocket relay on the local network. Every
//! message is a JSON string produced by the frontend, so the relay stays
//! transport-only: the host window remains the source of truth for the canvas.
//!
//! The same TCP listener also serves the bundled frontend over HTTP. Browser
//! guests open the shown `http://…` link, get the app without installing
//! anything, and then connect back to the listener as a WebSocket client. In
//! production Tauri embeds those assets in the executable; in development the
//! asset resolver reads them from `dist`, so run `npm run build` once first.
//!
//! Guests authenticate with a random token carried in the query string. There
//! is no TLS: `http://` and `ws://` keep the app dependency-free and work on
//! any LAN, but it means traffic is only protected by the network itself. The
//! UI states this explicitly.

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::IpAddr;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc::{channel, Sender};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{accept_async, WebSocketStream};
use uuid::Uuid;

const MAX_CLIENTS: usize = 24;
// Bound the per-client outgoing queue: a stalled browser guest should never
// make the host accumulate workspace snapshots until memory explodes.
const MAX_OUTGOING_MESSAGES: usize = 128;
const TOKEN_LEN: usize = 16;
const MAX_HEAD_BYTES: usize = 16 * 1024;
const MAX_MCP_BODY: usize = 2 * 1024 * 1024;
const HEAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);
const MCP_RESPONSE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

type Clients = Arc<Mutex<HashMap<String, Sender<Message>>>>;
type PendingMcp = Arc<Mutex<HashMap<String, tokio::sync::oneshot::Sender<String>>>>;

/// Shared state for the LAN relay. A single app can either host a listener or
/// hold outgoing guest connections, never both at the same time.
#[derive(Default)]
pub struct LanState {
    clients: Clients,
    pending_mcp: PendingMcp,
    host_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LanMessageEvent {
    client_id: String,
    text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LanPeerEvent {
    client_id: String,
    connected: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct McpRequestEvent {
    request_id: String,
    session_id: String,
    user_id: String,
    body: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanHostInfo {
    port: u16,
    token: String,
    addresses: Vec<String>,
    urls: Vec<String>,
    browser_urls: Vec<String>,
    mcp_urls: Vec<String>,
    mcp_path: String,
    browser_ready: bool,
}

fn session_token() -> String {
    let id = Uuid::new_v4().simple().to_string();
    id[..TOKEN_LEN].to_string()
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut output, "{byte:02x}");
    }
    output
}

/// Per-user AI token derived from the LAN session credential and the user id.
/// Mirrors src/ai/token.js: bps.<userId>.<sha256(sessionToken + ":" + userId)>
fn derive_ai_token(session_token: &str, user_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("{session_token}:{user_id}").as_bytes());
    format!("bps.{user_id}.{}", hex_encode(&hasher.finalize()))
}

fn verify_ai_token(session_token: &str, authorization: &str) -> Option<String> {
    let trimmed = authorization.trim();
    let token = trimmed
        .strip_prefix("Bearer ")
        .or_else(|| trimmed.strip_prefix("bearer "))
        .unwrap_or(trimmed)
        .trim();
    let rest = token.strip_prefix("bps.")?;
    let (user_id, signature) = rest.rsplit_once('.')?;
    if user_id.is_empty()
        || user_id.len() > 96
        || !user_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return None;
    }
    let expected = derive_ai_token(session_token, user_id);
    let expected_signature = expected.rsplit_once('.')?.1;
    if signature.len() != expected_signature.len() {
        return None;
    }
    let mut diff = 0u8;
    for (left, right) in signature.bytes().zip(expected_signature.bytes()) {
        diff |= left ^ right;
    }
    if diff == 0 {
        Some(user_id.to_string())
    } else {
        None
    }
}

fn is_virtual_interface(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [
        "docker", "br-", "veth", "virbr", "vmnet", "lxc", "cni", "flannel", "kube",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
}

/// Lower is better. Physical adapters rank ahead of VPNs, which rank ahead of
/// virtual machine switches that are rarely reachable from other devices.
fn interface_rank(name: &str) -> u8 {
    let name = name.to_ascii_lowercase();
    if [
        "virtual",
        "vmware",
        "virtualbox",
        "vbox",
        "vethernet",
        "hyper-v",
        "wsl",
    ]
    .iter()
    .any(|needle| name.contains(needle))
    {
        3
    } else if ["tailscale", "zerotier", "wireguard", "wg", "tun", "tap"]
        .iter()
        .any(|needle| name.contains(needle))
    {
        1
    } else {
        0
    }
}

/// IPv4 addresses a collaborator could reach, physical adapters and private
/// ranges first.
fn lan_addresses() -> Vec<IpAddr> {
    let mut entries: Vec<(u8, bool, IpAddr)> = Vec::new();

    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (name, ip) in interfaces {
            let IpAddr::V4(v4) = ip else { continue };
            if v4.is_loopback() || v4.is_link_local() || v4.is_unspecified() {
                continue;
            }
            if is_virtual_interface(&name) {
                continue;
            }
            if entries.iter().any(|(_, _, existing)| *existing == ip) {
                continue;
            }
            entries.push((interface_rank(&name), !v4.is_private(), ip));
        }
    }

    if entries.is_empty() {
        if let Ok(ip) = local_ip_address::local_ip() {
            if !ip.is_loopback() && !ip.is_unspecified() {
                entries.push((0, false, ip));
            }
        }
    }

    entries.sort_by_key(|(rank, public, ip)| (*rank, *public, ip.to_string()));
    entries.into_iter().map(|(_, _, ip)| ip).collect()
}

fn invite_urls(port: u16, token: &str) -> (Vec<String>, Vec<String>, Vec<String>) {
    let addresses = lan_addresses();
    let mut urls = Vec::new();
    let mut browser_urls = Vec::new();
    let mut labels = Vec::new();

    for ip in &addresses {
        labels.push(ip.to_string());
        urls.push(format!("ws://{ip}:{port}/?token={token}"));
        browser_urls.push(format!("http://{ip}:{port}/?token={token}"));
    }

    if urls.is_empty() {
        labels.push("127.0.0.1".to_string());
        urls.push(format!("ws://127.0.0.1:{port}/?token={token}"));
        browser_urls.push(format!("http://127.0.0.1:{port}/?token={token}"));
    }

    (labels, urls, browser_urls)
}

fn stop_host(state: &LanState) {
    if let Some(task) = state.host_task.lock().unwrap().take() {
        task.abort();
    }

    let mut clients = state.clients.lock().unwrap();
    for sender in clients.values() {
        let _ = sender.try_send(Message::Close(None));
    }
    clients.clear();

    let pending = std::mem::take(&mut *state.pending_mcp.lock().unwrap());
    for (_, sender) in pending {
        let _ = sender.send(

            "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32000,\"message\":\"The LAN host stopped.\"}}"
                .to_string(),
        );
    }
}

#[tauri::command]
pub async fn lan_host_start(
    app: AppHandle,
    state: State<'_, LanState>,
) -> Result<LanHostInfo, String> {
    stop_host(state.inner());

    let token = session_token();
    let listener = TcpListener::bind(("0.0.0.0", 0))
        .await
        .map_err(|error| format!("Could not open a LAN port: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Could not read the LAN port: {error}"))?
        .port();

    let clients = state.clients.clone();
    let pending = state.pending_mcp.clone();
    let app_handle = app.clone();
    let expected = token.clone();

    let task = tauri::async_runtime::spawn(async move {
        loop {
            let Ok((stream, _peer)) = listener.accept().await else {
                break;
            };

            let clients = clients.clone();
            let pending = pending.clone();
            let app = app_handle.clone();
            let expected = expected.clone();
            tauri::async_runtime::spawn(async move {
                handle_connection(app, clients, pending, stream, expected).await;
            });
        }
    });

    *state.host_task.lock().unwrap() = Some(task);

    // Browser guests need the embedded frontend. A Tauri dev run without a
    // prior `npm run build` has no `dist` directory, so report it instead of
    // handing out a link that would 404.
    let browser_ready = app.asset_resolver().get("index.html".to_string()).is_some();
    let (addresses, urls, mut browser_urls) = invite_urls(port, &token);
    if !browser_ready {
        browser_urls.clear();
    }
    let mcp_urls = urls
        .iter()
        .map(|url| {
            let rest = url.strip_prefix("ws://").unwrap_or(url);
            let host = rest.split('/').next().unwrap_or(rest);
            format!("http://{host}/mcp")
        })
        .collect();

    Ok(LanHostInfo {
        port,
        token,
        addresses,
        urls,
        browser_urls,
        mcp_urls,
        mcp_path: "/mcp".to_string(),
        browser_ready,
    })
}

#[tauri::command]
pub async fn lan_host_stop(state: State<'_, LanState>) -> Result<(), String> {
    stop_host(state.inner());
    Ok(())
}

#[tauri::command]
pub async fn lan_connect(
    app: AppHandle,
    state: State<'_, LanState>,
    url: String,
) -> Result<String, String> {
    let url = url.trim();
    if !url.starts_with("ws://") {
        return Err("Use the ws:// address shown by the host.".to_string());
    }

    let (stream, _response) = tokio::time::timeout(
        std::time::Duration::from_secs(6),
        tokio_tungstenite::connect_async(url),
    )
    .await
    .map_err(|_| "The host did not answer. Check the address and the host firewall.".to_string())?
    .map_err(|error| format!("Could not reach the host: {error}"))?;

    let client_id = Uuid::new_v4().to_string();
    let clients = state.clients.clone();
    let app_handle = app.clone();
    let id = client_id.clone();

    tauri::async_runtime::spawn(async move {
        pump_client(app_handle, clients, id, stream).await;
    });

    Ok(client_id)
}

#[tauri::command]
pub async fn lan_send(
    state: State<'_, LanState>,
    client_id: String,
    text: String,
) -> Result<(), String> {
    let sender = state.clients.lock().unwrap().get(&client_id).cloned();
    if let Some(sender) = sender {
        // A collaborator that just left is not an error: the peer event that
        // follows closes the channel on the frontend. If the outgoing queue is
        // full the slow peer simply misses this update; the next snapshot syncs.
        let _ = sender.try_send(Message::Text(text.into()));
    }
    Ok(())
}

#[tauri::command]
pub async fn lan_close(state: State<'_, LanState>, client_id: String) -> Result<(), String> {
    let sender = state.clients.lock().unwrap().remove(&client_id);
    if let Some(sender) = sender {
        let _ = sender.try_send(Message::Close(None));
    }
    Ok(())
}

/// One TCP listener serves browser guests (static app assets), the LAN
/// collaboration relay and the MCP Streamable HTTP endpoint at `/mcp`.
async fn handle_connection(
    app: AppHandle,
    clients: Clients,
    pending: PendingMcp,
    mut stream: TcpStream,
    session_token: String,
) {
    let mut buffer = Vec::with_capacity(1024);
    let header_end = loop {
        if let Some(index) = find_header_end(&buffer) {
            break index;
        }
        if buffer.len() >= MAX_HEAD_BYTES {
            write_http_status(
                &mut stream,
                "431 Request Header Fields Too Large",
                "Headers too large.",
            )
            .await;
            return;
        }

        let mut chunk = [0u8; 1024];
        match tokio::time::timeout(HEAD_TIMEOUT, stream.read(&mut chunk)).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => return,
            Ok(Ok(read)) => buffer.extend_from_slice(&chunk[..read]),
        }
    };

    let head = String::from_utf8_lossy(&buffer[..header_end]).into_owned();
    let mut lines = head.lines();
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/").to_string();

    let mut headers: Vec<(String, String)> = Vec::new();
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
        }
    }

    let websocket = headers.iter().any(|(name, value)| {
        name == "upgrade" && value.to_ascii_lowercase().contains("websocket")
    });

    if websocket {
        if !has_token_in_target(&target, &session_token) {
            write_http_status(
                &mut stream,
                "403 Forbidden",
                "Invalid or missing session token.",
            )
            .await;
            return;
        }

        // The handshake request was already consumed above. Replay it to
        // tungstenite so it can validate and answer the upgrade itself.
        let prefixed = PrefixedStream::new(buffer, stream);
        match accept_async(prefixed).await {
            Ok(ws) => {
                let client_id = Uuid::new_v4().to_string();
                pump_client(app, clients, client_id, ws).await;
            }
            Err(_) => {
                // Handshake rejected (not a WebSocket, bad key, too many clients).
            }
        }
        return;
    }

    let path = target.split(['?', '#']).next().unwrap_or("/");
    if path == "/mcp" {
        let body_prefix = buffer[header_end + 4..].to_vec();
        handle_mcp_request(
            &app,
            &pending,
            &mut stream,
            method,
            &headers,
            body_prefix,
            &session_token,
        )
        .await;
        return;
    }

    if !matches!(method, "GET" | "HEAD") {
        write_http_status(
            &mut stream,
            "405 Method Not Allowed",
            "Only GET is supported.",
        )
        .await;
        return;
    }

    serve_http(&app, &mut stream, &target, method == "HEAD").await;
}

fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(header, _)| header == name)
        .map(|(_, value)| value.as_str())
}

async fn write_http_bytes(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    extra_headers: &[(String, String)],
) {
    let mut header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Mcp-Session-Id\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n",
        body.len()
    );
    for (name, value) in extra_headers {
        header.push_str(&format!("{name}: {value}\r\n"));
    }
    header.push_str("\r\n");
    let _ = stream.write_all(header.as_bytes()).await;
    if !body.is_empty() && stream.write_all(body).await.is_err() {
        return;
    }
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
}

fn mcp_error(message: &str) -> String {
    format!(
        "{{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{{\"code\":-32000,\"message\":{}}}}}",
        serde_json::to_string(message).unwrap_or_else(|_| "\"MCP error\"".to_string())
    )
}

async fn handle_mcp_request(
    app: &AppHandle,
    pending: &PendingMcp,
    stream: &mut TcpStream,
    method: &str,
    headers: &[(String, String)],
    body_prefix: Vec<u8>,
    session_token: &str,
) {
    if method == "OPTIONS" {
        let extra = vec![
            (
                "Access-Control-Allow-Methods".to_string(),
                "POST, GET, DELETE, OPTIONS".to_string(),
            ),
            (
                "Access-Control-Allow-Headers".to_string(),
                "Authorization, Content-Type, Mcp-Session-Id".to_string(),
            ),
        ];
        write_http_bytes(stream, "204 No Content", "text/plain", b"", &extra).await;
        return;
    }

    if method != "POST" {
        let extra = vec![("Allow".to_string(), "POST, OPTIONS".to_string())];
        write_http_bytes(
            stream,
            "405 Method Not Allowed",
            "application/json",
            mcp_error("Use POST for MCP Streamable HTTP requests.").as_bytes(),
            &extra,
        )
        .await;
        return;
    }

    let authorization = header_value(headers, "authorization").unwrap_or("");
    let Some(user_id) = verify_ai_token(session_token, authorization) else {
        let extra = vec![(
            "WWW-Authenticate".to_string(),
            "Bearer realm=\"Blueprint Studio MCP\"".to_string(),
        )];
        write_http_bytes(
            stream,
            "401 Unauthorized",
            "application/json",
            mcp_error("Invalid or missing AI access token.").as_bytes(),
            &extra,
        )
        .await;
        return;
    };

    let content_length = header_value(headers, "content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_MCP_BODY {
        write_http_bytes(
            stream,
            "413 Payload Too Large",
            "application/json",
            mcp_error("MCP request body is too large.").as_bytes(),
            &[],
        )
        .await;
        return;
    }

    let mut body = body_prefix;
    while body.len() < content_length {
        let mut chunk = [0u8; 4096];
        let need = (content_length - body.len()).min(chunk.len());
        match tokio::time::timeout(HEAD_TIMEOUT, stream.read(&mut chunk[..need])).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
            Ok(Ok(read)) => body.extend_from_slice(&chunk[..read]),
        }
    }
    if body.len() > content_length {
        body.truncate(content_length);
    }

    let body_text = match String::from_utf8(body) {
        Ok(text) => text,
        Err(_) => {
            write_http_bytes(
                stream,
                "400 Bad Request",
                "application/json",
                mcp_error("MCP body must be UTF-8 JSON.").as_bytes(),
                &[],
            )
            .await;
            return;
        }
    };

    let parsed: serde_json::Value = match serde_json::from_str(&body_text) {
        Ok(value) => value,
        Err(_) => {
            write_http_bytes(
                stream,
                "400 Bad Request",
                "application/json",
                "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"Parse error\"}}"
                    .as_bytes(),
                &[],
            )
            .await;
            return;
        }
    };

    let method_name = parsed
        .get("method")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    let is_batch = parsed.is_array();
    let is_notification = !is_batch
        && (method_name == "notifications/initialized"
            || method_name.starts_with("notifications/")
            || !parsed.get("id").is_some_and(|id| !id.is_null()));

    let session_id = header_value(headers, "mcp-session-id")
        .filter(|value| !value.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let session_header = vec![("Mcp-Session-Id".to_string(), session_id.clone())];

    if is_notification {
        write_http_bytes(stream, "202 Accepted", "application/json", b"", &session_header).await;
        return;
    }

    let request_id = Uuid::new_v4().to_string();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    pending.lock().unwrap().insert(request_id.clone(), sender);

    let emitted = app.emit(
        "mcp-request",
        McpRequestEvent {
            request_id: request_id.clone(),
            session_id,
            user_id,
            body: body_text,
        },
    );
    if emitted.is_err() {
        pending.lock().unwrap().remove(&request_id);
        write_http_bytes(
            stream,
            "500 Internal Server Error",
            "application/json",
            mcp_error("Could not reach the Blueprint Studio host.").as_bytes(),
            &session_header,
        )
        .await;
        return;
    }

    match tokio::time::timeout(MCP_RESPONSE_TIMEOUT, receiver).await {
        Ok(Ok(response)) => {
            if response.trim().is_empty() || response.trim() == "null" {
                write_http_bytes(stream, "202 Accepted", "application/json", b"", &session_header)
                    .await;
            } else {
                write_http_bytes(
                    stream,
                    "200 OK",
                    "application/json",
                    response.as_bytes(),
                    &session_header,
                )
                .await;
            }
        }
        Ok(Err(_)) => {
            write_http_bytes(
                stream,
                "500 Internal Server Error",
                "application/json",
                mcp_error("The Blueprint Studio host did not answer.").as_bytes(),
                &session_header,
            )
            .await;
        }
        Err(_) => {
            pending.lock().unwrap().remove(&request_id);
            write_http_bytes(
                stream,
                "504 Gateway Timeout",
                "application/json",
                mcp_error("Timed out waiting for the Blueprint Studio host.").as_bytes(),
                &session_header,
            )
            .await;
        }
    }
}

#[tauri::command]
pub fn mcp_respond(
    state: State<'_, LanState>,
    request_id: String,
    body: String,
) -> Result<(), String> {
    if let Some(sender) = state.pending_mcp.lock().unwrap().remove(&request_id) {
        let _ = sender.send(body);
    }
    Ok(())
}

fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

fn has_token_in_target(target: &str, token: &str) -> bool {
    let Some((_, query)) = target.split_once('?') else {
        return false;
    };
    let query = query.split('#').next().unwrap_or(query);
    query.split('&').any(|pair| {
        let mut parts = pair.splitn(2, '=');
        matches!(
            (parts.next(), parts.next()),
            (Some("token"), Some(value)) if value == token
        )
    })
}

/// Serve the frontend bundled by Tauri. In production the bytes are embedded
/// in the executable; in dev they come from `dist` through Tauri's resolver.
async fn serve_http(app: &AppHandle, stream: &mut TcpStream, target: &str, head_only: bool) {
    let path = target.split(['?', '#']).next().unwrap_or("/");
    if is_unsafe_path(path) {
        write_http_status(stream, "400 Bad Request", "Bad path.").await;
        return;
    }

    let resolver = app.asset_resolver();
    let asset_path = if path.is_empty() || path == "/" {
        "index.html".to_string()
    } else {
        path.to_string()
    };

    let mut asset = resolver.get(asset_path.clone());
    // The app has no client-side router today, but falling back to the shell
    // for extension-less paths keeps deep links working if one is added.
    if asset.is_none() && !path.rsplit('/').next().unwrap_or("").contains('.') {
        asset = resolver.get("index.html".to_string());
    }

    let Some(asset) = asset else {
        write_http_status(stream, "404 Not Found", "Not found.").await;
        return;
    };

    let cache = if asset_path == "index.html" || asset_path.ends_with(".html") {
        "no-store"
    } else if asset_path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let content_type = if asset.mime_type.is_empty() {
        "application/octet-stream"
    } else {
        asset.mime_type.as_str()
    };

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: {cache}\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        asset.bytes.len()
    );

    if stream.write_all(header.as_bytes()).await.is_err() {
        return;
    }
    if !head_only && stream.write_all(&asset.bytes).await.is_err() {
        return;
    }
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
}

fn is_unsafe_path(path: &str) -> bool {
    if !path.starts_with('/') {
        return true;
    }
    let lowered = path.to_ascii_lowercase();
    lowered.contains("..")
        || lowered.contains('\\')
        || lowered.contains(':')
        || lowered.contains('\0')
        || lowered.contains("//")
        || lowered.contains("%2e")
        || lowered.contains("%2f")
        || lowered.contains("%3a")
        || lowered.contains("%5c")
}

async fn write_http_status(stream: &mut TcpStream, status: &str, message: &str) {
    let body = format!("{message}\n");
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
}

/// A stream that yields already-read bytes before delegating to the socket.
/// Needed because the HTTP request head is read before tungstenite sees it.
struct PrefixedStream<S> {
    prefix: Vec<u8>,
    offset: usize,
    inner: S,
}

impl<S> PrefixedStream<S> {
    fn new(prefix: Vec<u8>, inner: S) -> Self {
        Self {
            prefix,
            offset: 0,
            inner,
        }
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for PrefixedStream<S> {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let this = self.get_mut();
        if this.offset < this.prefix.len() {
            let remaining = &this.prefix[this.offset..];
            let take = remaining.len().min(buf.remaining());
            buf.put_slice(&remaining[..take]);
            this.offset += take;
            return Poll::Ready(Ok(()));
        }

        Pin::new(&mut this.inner).poll_read(cx, buf)
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for PrefixedStream<S> {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.get_mut().inner).poll_write(cx, buf)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_shutdown(cx)
    }

    fn poll_write_vectored(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[std::io::IoSlice<'_>],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.get_mut().inner).poll_write_vectored(cx, bufs)
    }

    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }
}

/// Read messages from one socket and forward them to the frontend. The writer
/// task drains a channel so `lan_send` never blocks on the socket.
async fn pump_client<S>(app: AppHandle, clients: Clients, client_id: String, ws: WebSocketStream<S>)
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = channel::<Message>(MAX_OUTGOING_MESSAGES);

    let full = {
        let mut map = clients.lock().unwrap();
        if map.len() >= MAX_CLIENTS {
            true
        } else {
            map.insert(client_id.clone(), tx);
            false
        }
    };

    if full {
        let _ = sink.send(Message::Close(None)).await;
        return;
    }

    let _ = app.emit(
        "lan-peer",
        LanPeerEvent {
            client_id: client_id.clone(),
            connected: true,
        },
    );

    let writer = tauri::async_runtime::spawn(async move {
        while let Some(message) = rx.recv().await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });

    while let Some(Ok(message)) = stream.next().await {
        if let Message::Text(text) = message {
            let _ = app.emit(
                "lan-message",
                LanMessageEvent {
                    client_id: client_id.clone(),
                    text: text.to_string(),
                },
            );
        }
    }

    clients.lock().unwrap().remove(&client_id);
    writer.abort();
    let _ = app.emit(
        "lan-peer",
        LanPeerEvent {
            client_id,
            connected: false,
        },
    );
}
