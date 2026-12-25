// LAN WebSocket transport.
//
// In the desktop build the Rust side owns the sockets and emits Tauri events.
// The host also serves the bundled app over HTTP on the same port, so browser
// guests can load it and open a native WebSocket directly. Both paths are
// adapted to the same tiny channel surface the WebRTC code uses
// (`readyState`, `send`, `onmessage`, `onclose`), so the collaboration state
// machine stays transport-agnostic.

import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '../platform'

const MESSAGE_EVENT = 'lan-message'
const PEER_EVENT = 'lan-peer'

export const LAN_HTTPS_MESSAGE =
  'This page is served over HTTPS, so the browser blocks ws:// LAN connections. ' +
  'Open the http:// link the host shared, or use the desktop app.'

/** A WebSocket-like channel backed by a Tauri-managed socket. */
export class LanChannel {
  constructor(clientId) {
    this.clientId = clientId
    this.readyState = 'connecting'
    this.onopen = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
  }

  send(text) {
    if (this.readyState !== 'open') return false
    invoke('lan_send', { clientId: this.clientId, text }).catch(() => {
      this.onerror?.({ message: 'Could not send to the collaborator.' })
    })
    return true
  }

  close() {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    invoke('lan_close', { clientId: this.clientId }).catch(() => {
      // The socket may already be gone; nothing else to do.
    })
  }

  /** Called once the underlying socket is ready. */
  open() {
    if (this.readyState === 'closed') return
    this.readyState = 'open'
    this.onopen?.()
  }

  /** Dispatch an incoming text frame from the Rust side. */
  receive(text) {
    if (this.readyState === 'closed') return
    this.onmessage?.({ data: text })
  }

  /** The other side went away (or the local socket closed). */
  remoteClose() {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    this.onclose?.()
  }
}

/** The same channel surface, backed by a real browser WebSocket. */
class BrowserLanChannel {
  constructor(url) {
    this.url = url
    this.socket = null
    this.readyState = 'connecting'
    this.onopen = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
  }

  start() {
    if (this.socket || this.readyState === 'closed') return

    let socket
    try {
      socket = new WebSocket(this.url)
    } catch (cause) {
      this.readyState = 'closed'
      this.onerror?.(cause)
      this.onclose?.()
      return
    }

    this.socket = socket
    socket.onopen = () => {
      if (this.readyState === 'closed') return
      this.readyState = 'open'
      this.onopen?.()
    }
    socket.onmessage = (event) => {
      if (typeof event.data === 'string') this.receive(event.data)
    }
    socket.onclose = () => this.remoteClose()
    socket.onerror = () => {
      this.onerror?.({ message: 'The LAN connection failed.' })
    }
  }

  send(text) {
    if (this.readyState !== 'open' || !this.socket) return false
    try {
      this.socket.send(text)
      return true
    } catch {
      return false
    }
  }

  close() {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    try {
      this.socket?.close()
    } catch {
      // Ignore already-closed sockets.
    }
  }

  receive(text) {
    if (this.readyState === 'closed') return
    this.onmessage?.({ data: text })
  }

  remoteClose() {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    this.onclose?.()
  }
}

/**
 * Subscribe to relay events. Returns an unlisten function; call it before
 * tearing the session down so late events cannot touch a stale channel map.
 */
export async function listenLan({ onMessage, onPeer }) {
  const unlisten = await Promise.all([
    listen(MESSAGE_EVENT, (event) => {
      const { clientId, text } = event.payload || {}
      if (clientId) onMessage(clientId, text)
    }),
    listen(PEER_EVENT, (event) => {
      const { clientId, connected } = event.payload || {}
      if (clientId) onPeer(clientId, Boolean(connected))
    }),
  ])

  return () => {
    for (const stop of unlisten) {
      try {
        stop()
      } catch {
        // Ignore listeners that are already gone.
      }
    }
  }
}

export function startLanHost() {
  return invoke('lan_host_start')
}

export function stopLanHost() {
  return invoke('lan_host_stop').catch(() => {})
}

/** True when this build can open a LAN WebSocket as a guest. */
export function lanJoinSupported() {
  if (isTauri()) return true
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return false
  // HTTPS pages block plain ws:// as mixed content.
  return window.location.protocol !== 'https:'
}

/**
 * When the host's `http://…/?token=…` link opens this page, build the matching
 * WebSocket address for the same host and port. Returns an empty string on
 * ordinary visits and on HTTPS pages, where ws:// would be blocked.
 */
export function lanInviteFromLocation() {
  if (typeof window === 'undefined') return ''
  if (window.location.protocol !== 'http:') return ''
  const token = new URLSearchParams(window.location.search).get('token')
  if (!token) return ''
  return `ws://${window.location.host}/?token=${encodeURIComponent(token)}`
}

/**
 * Create a guest channel for a LAN invite.
 *
 * Desktop guests go through Rust so the socket outlives the webview IPC call
 * and applies the same token/timeout handling as the host. Browser guests use
 * a native WebSocket, which is only possible from an HTTP page.
 */
export async function createLanGuest(invite) {
  const url = normalizeLanInvite(invite)

  if (isTauri()) {
    const clientId = await invoke('lan_connect', { url })
    const channel = new LanChannel(clientId)
    return {
      channel,
      start: () => channel.open(),
      subscribe: (onMessage, onPeer) =>
        listenLan({
          onMessage: (id, text) => {
            if (id === clientId) onMessage(text)
          },
          onPeer: (id, connected) => {
            if (id === clientId) onPeer(connected)
          },
        }),
    }
  }

  if (!lanJoinSupported()) throw new Error(LAN_HTTPS_MESSAGE)
  const channel = new BrowserLanChannel(url)
  return {
    channel,
    start: () => channel.start(),
    subscribe: async () => () => {},
  }
}

/**
 * Accept the address the host shared. People often paste a bare `ip:port`, a
 * browser-style `http://` address, or the URL wrapped in quotes, so normalize
 * all of those to the `ws://` URL the transport expects.
 */
export function normalizeLanInvite(value) {
  let url = String(value || '')
    .trim()
    .replace(/^["'<]+|["'>]+$/g, '')

  if (!url) throw new Error('Paste the host address first.')
  if (/^BP[01]\./.test(url)) {
    throw new Error(
      'That is a WebRTC invite, not a LAN address. Paste the ws:// address the host copied, or use the WebRTC field below.',
    )
  }

  if (/^https:\/\//i.test(url)) {
    throw new Error('LAN sessions use ws://, not https://. Paste the address the host copied.')
  }
  if (/^http:\/\//i.test(url)) {
    url = `ws://${url.slice('http://'.length)}`
  } else if (!/^wss?:\/\//i.test(url)) {
    url = `ws://${url.replace(/^\/+/, '')}`
  }

  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('That does not look like a LAN address.')
  }

  if (parsed.protocol !== 'ws:') {
    throw new Error('LAN sessions use ws://, not wss://.')
  }
  if (!parsed.hostname) throw new Error('The LAN address is missing a host.')

  return parsed.toString()
}

const MCP_REQUEST_EVENT = 'mcp-request'

/**
 * Subscribe to MCP JSON-RPC requests forwarded by the Rust HTTP listener.
 * The host frontend answers each one through `respondMcp`.
 */
export async function listenMcpRequests(onRequest) {
  return listen(MCP_REQUEST_EVENT, (event) => {
    const payload = event.payload || {}
    if (payload.requestId && payload.body) onRequest(payload)
  })
}

export function respondMcp(requestId, body) {
  return invoke('mcp_respond', { requestId, body })
}
