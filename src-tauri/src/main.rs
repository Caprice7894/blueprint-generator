// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
use std::io::{self, BufRead, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

fn main() {
    if env::args().any(|arg| arg == "--mcp-stdio") {
        run_mcp_stdio();
        return;
    }
    blueprint_studio_lib::run()
}

fn post_json(
    url: &str,
    token: &str,
    session_id: Option<&str>,
    payload: &str,
) -> Result<(Option<String>, Option<String>), String> {
    let rest = url
        .strip_prefix("http://")
        .ok_or_else(|| "The MCP bridge only supports http:// URLs.".to_string())?;
    let (authority, path) = match rest.split_once('/') {
        Some((host, tail)) => (host, format!("/{tail}")),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => (
            host,
            port.parse::<u16>()
                .map_err(|_| "Invalid MCP bridge port.".to_string())?,
        ),
        None => (authority, 80u16),
    };
    if host.is_empty() {
        return Err("The MCP bridge URL is missing a host.".to_string());
    }

    let address = format!("{host}:{port}");
    let mut stream = TcpStream::connect(&address)
        .map_err(|error| format!("Could not reach {address}: {error}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(130)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let session_header = session_id
        .map(|id| format!("Mcp-Session-Id: {id}\r\n"))
        .unwrap_or_default();
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: {authority}\r\nAuthorization: Bearer {token}\r\n{session_header}Content-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|error| format!("Could not send to Blueprint Studio: {error}"))?;
    let _ = stream.flush();

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|error| format!("Could not read the Blueprint Studio response: {error}"))?;

    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| "Blueprint Studio returned an invalid HTTP response.".to_string())?;
    let head = String::from_utf8_lossy(&raw[..split]);
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(0);
    let response_session = head.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        if name.trim().eq_ignore_ascii_case("mcp-session-id") {
            let value = value.trim();
            (!value.is_empty()).then(|| value.to_string())
        } else {
            None
        }
    });
    let body = String::from_utf8_lossy(&raw[split + 4..]).into_owned();

    if (200..300).contains(&status) {
        let response = if body.trim().is_empty() || body.trim() == "null" {
            None
        } else {
            Some(body)
        };
        Ok((response, response_session))
    } else {
        Err(format!(
            "Blueprint Studio MCP returned HTTP {status}: {}",
            body.trim()
        ))
    }
}

fn run_mcp_stdio() {
    let url = env::var("BLUEPRINT_MCP_URL")
        .or_else(|_| env::var("BLUEPRINT_STUDIO_MCP_URL"))
        .unwrap_or_default();
    let token = env::var("BLUEPRINT_MCP_TOKEN")
        .or_else(|_| env::var("BLUEPRINT_STUDIO_MCP_TOKEN"))
        .unwrap_or_default();

    if url.trim().is_empty() || token.trim().is_empty() {
        eprintln!(
            "Blueprint Studio MCP stdio bridge needs BLUEPRINT_MCP_URL and BLUEPRINT_MCP_TOKEN."
        );
        std::process::exit(2);
    }

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut output = stdout.lock();
    let mut session_id: Option<String> = None;

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let payload = line.trim();
        if payload.is_empty() {
            continue;
        }
        match post_json(url.trim(), token.trim(), session_id.as_deref(), payload) {
            Ok((response, next_session)) => {
                if let Some(id) = next_session {
                    session_id = Some(id);
                }
                if let Some(response) = response {
                    if writeln!(output, "{response}").is_err() {
                        break;
                    }
                    let _ = output.flush();
                }
            }
            Err(message) => {
                eprintln!("{message}");
            }
        }
    }
}
