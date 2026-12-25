import { invoke } from '@tauri-apps/api/core'

/** True when the page is running inside a Tauri webview. */
export function isTauri() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export const WEBRTC_UNAVAILABLE_MESSAGE =
  'This browser does not provide WebRTC, so browser collaboration is unavailable. ' +
  'Open the page in Chrome, Edge, Firefox or Safari. The desktop app uses a LAN ' +
  'WebSocket transport and does not need WebRTC.'

/**
 * True when the current webview exposes WebRTC peer connections.
 *
 * Windows WebView2 and macOS WKWebView include WebRTC. WebKitGTK on Linux is
 * commonly built with ENABLE_WEB_RTC=OFF (Debian and Arch do), so the API is
 * missing entirely and there is nothing the app can enable at runtime.
 */
export function supportsWebRTC() {
  return typeof window !== 'undefined' && typeof window.RTCPeerConnection === 'function'
}

/**
 * Ask for confirmation using a native Tauri dialog when available and the
 * browser dialog everywhere else. Always resolves to a boolean.
 */
export async function confirmAction(message, title = 'Blueprint Studio') {
  if (isTauri()) {
    try {
      return await invoke('confirm_dialog', { message, title })
    } catch {
      // Fall back to the webview dialog below.
    }
  }
  return typeof window === 'undefined' ? false : window.confirm(message)
}

/** Copy text to the clipboard, with a legacy fallback for older webviews. */
export async function copyText(text) {
  if (!text) return false

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Permission denied or insecure context — try the legacy path.
  }

  try {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    return copied
  } catch {
    return false
  }
}
