// Manual WebRTC signaling for serverless, peer-to-peer sessions.
//
// The host and guest exchange two compact codes (offer + answer). Each code is
// a deflate-raw compressed SDP wrapped in base64url, so it stays small enough to
// fit in a QR code without any signaling server.

import { WEBRTC_UNAVAILABLE_MESSAGE, supportsWebRTC } from '../platform'

const PREFIX_DEFLATE = 'BP1.'
const PREFIX_PLAIN = 'BP0.'

const PEER_CONFIG = {
  // Fully local: no STUN/TURN infrastructure. Host candidates (including mDNS)
  // are enough for devices on the same LAN.
  iceServers: [],
  bundlePolicy: 'max-bundle',
  iceCandidatePoolSize: 0,
}

function toBase64Url(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export async function packSignal(payload) {
  const json = JSON.stringify(payload)
  if (typeof CompressionStream === 'undefined') {
    return `${PREFIX_PLAIN}${toBase64Url(new TextEncoder().encode(json))}`
  }

  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  const buffer = await new Response(stream).arrayBuffer()
  return `${PREFIX_DEFLATE}${toBase64Url(new Uint8Array(buffer))}`
}

export async function unpackSignal(rawCode) {
  const code = String(rawCode || '').trim()
  if (!code) throw new Error('Paste a session code first.')

  let json
  if (code.startsWith(PREFIX_DEFLATE)) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot read compressed session codes.')
    }
    const bytes = fromBase64Url(code.slice(PREFIX_DEFLATE.length))
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    json = await new Response(stream).text()
  } else if (code.startsWith(PREFIX_PLAIN)) {
    json = new TextDecoder().decode(fromBase64Url(code.slice(PREFIX_PLAIN.length)))
  } else {
    throw new Error('That does not look like a Blueprint session code.')
  }

  let payload
  try {
    payload = JSON.parse(json)
  } catch {
    throw new Error('The session code is corrupt or incomplete.')
  }

  if (!payload?.description?.sdp || !payload?.kind) {
    throw new Error('The session code is missing its WebRTC description.')
  }
  return payload
}

function waitForIceGathering(pc, timeout = 4500) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    let timer = null
    const finish = () => {
      if (timer) clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', onChange)
      resolve()
    }
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
    pc.addEventListener('icegatheringstatechange', onChange)
    timer = setTimeout(finish, timeout)
  })
}

function requireWebRTC() {
  if (!supportsWebRTC()) throw new Error(WEBRTC_UNAVAILABLE_MESSAGE)
}

export async function createOffer() {
  requireWebRTC()
  const pc = new RTCPeerConnection(PEER_CONFIG)
  const channel = pc.createDataChannel('blueprint-collab', { ordered: true })
  const offer = await pc.createOffer()
  await pc.setLocalDescription(offer)
  await waitForIceGathering(pc)
  const code = await packSignal({ kind: 'offer', description: pc.localDescription })
  return { pc, channel, code }
}

export async function createAnswer(offerCode, { onChannel } = {}) {
  requireWebRTC()
  const payload = await unpackSignal(offerCode)
  if (payload.kind !== 'offer') {
    throw new Error('That code is an answer, not an invite. Ask the host for a new invite code.')
  }

  const pc = new RTCPeerConnection(PEER_CONFIG)
  if (onChannel) {
    pc.addEventListener('datachannel', (event) => onChannel(event.channel))
  }

  await pc.setRemoteDescription(payload.description)
  const answer = await pc.createAnswer()
  await pc.setLocalDescription(answer)
  await waitForIceGathering(pc)
  const code = await packSignal({ kind: 'answer', description: pc.localDescription })
  return { pc, code }
}

export async function applyAnswer(pc, answerCode) {
  const payload = await unpackSignal(answerCode)
  if (payload.kind !== 'answer') {
    throw new Error('That code is an invite, not an answer. Paste the code the guest sent you.')
  }
  await pc.setRemoteDescription(payload.description)
  return payload
}

export function closePeer(pc, channel) {
  try {
    channel?.close()
  } catch {
    // Ignore already-closed channels.
  }
  try {
    pc?.close()
  } catch {
    // Ignore already-closed connections.
  }
}
