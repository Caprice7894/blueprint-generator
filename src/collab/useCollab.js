import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyAnswer, closePeer, createAnswer, createOffer } from './signaling'
import { canonicalWorkspace, workspaceSignature } from './workspace'
import { uid } from '../blueprint/utils'

const USER_KEY = 'blueprint-studio:collab-user:v1'
const CURSOR_THROTTLE = 40
const STATE_DEBOUNCE = 70
const CURSOR_TTL = 8000

const COLORS = [
  '#f97316',
  '#38bdf8',
  '#a78bfa',
  '#34d399',
  '#f472b6',
  '#fbbf24',
  '#22d3ee',
  '#fb7185',
]

function pickColor(seed = '') {
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  }
  return COLORS[hash % COLORS.length]
}

function normalizeUser(user = {}) {
  const id = String(user.id || uid('user'))
  return {
    id,
    name: String(user.name || 'Guest').slice(0, 28),
    color: /^#[0-9a-f]{6}$/i.test(user.color || '') ? user.color : pickColor(id),
  }
}

function loadUser() {
  try {
    const raw = window.sessionStorage.getItem(USER_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed?.id) return normalizeUser(parsed)
    }
  } catch {
    // Ignore unavailable storage.
  }

  const id = uid('user')
  const user = normalizeUser({
    id,
    name: `Guest ${id.slice(-4)}`,
    color: pickColor(id),
  })
  try {
    window.sessionStorage.setItem(USER_KEY, JSON.stringify(user))
  } catch {
    // Ignore unavailable storage.
  }
  return user
}

function send(channel, message) {
  if (channel?.readyState !== 'open') return false
  try {
    channel.send(JSON.stringify(message))
    return true
  } catch {
    return false
  }
}

function readMessage(event) {
  try {
    const parsed = JSON.parse(event.data)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export function useCollab({ nodes, projectName, onRemoteWorkspace }) {
  const [self, setSelf] = useState(loadUser)
  const [role, setRole] = useState(null)
  const [status, setStatus] = useState('idle')
  const [offerCode, setOfferCode] = useState('')
  const [answerCode, setAnswerCode] = useState('')
  const [error, setError] = useState('')
  const [peers, setPeers] = useState([])
  const [remoteCursors, setRemoteCursors] = useState({})
  const [connectionEpoch, setConnectionEpoch] = useState(0)

  const selfRef = useRef(self)
  const nodesRef = useRef(nodes)
  const projectNameRef = useRef(projectName)
  const roleRef = useRef(role)
  const onRemoteRef = useRef(onRemoteWorkspace)
  const hostPeersRef = useRef(new Map())
  const pendingRef = useRef(null)
  const guestRef = useRef(null)
  const guestOpenRef = useRef(false)
  const guestInitializedRef = useRef(false)
  const lastAppliedRef = useRef('')
  const stateTimerRef = useRef(null)
  const cursorTimerRef = useRef(null)
  const lastCursorAtRef = useRef(0)
  const pendingCursorRef = useRef(null)
  const sessionTokenRef = useRef(0)

  useEffect(() => {
    selfRef.current = self
  }, [self])

  useEffect(() => {
    nodesRef.current = nodes
    projectNameRef.current = projectName
  }, [nodes, projectName])

  useEffect(() => {
    roleRef.current = role
  }, [role])

  useEffect(() => {
    onRemoteRef.current = onRemoteWorkspace
  }, [onRemoteWorkspace])

  const bumpConnection = useCallback(() => setConnectionEpoch((value) => value + 1), [])

  const clearStateTimer = useCallback(() => {
    if (stateTimerRef.current) {
      window.clearTimeout(stateTimerRef.current)
      stateTimerRef.current = null
    }
  }, [])

  const resetSession = useCallback(() => {
    sessionTokenRef.current += 1
    clearStateTimer()
    if (cursorTimerRef.current) {
      window.clearTimeout(cursorTimerRef.current)
      cursorTimerRef.current = null
    }
    for (const peer of hostPeersRef.current.values()) closePeer(peer.pc, peer.channel)
    hostPeersRef.current.clear()
    if (pendingRef.current) closePeer(pendingRef.current.pc, pendingRef.current.channel)
    pendingRef.current = null
    if (guestRef.current) closePeer(guestRef.current.pc, guestRef.current.channel)
    guestRef.current = null
    guestOpenRef.current = false
    guestInitializedRef.current = false
    lastAppliedRef.current = ''
    roleRef.current = null
    setRole(null)
    setStatus('idle')
    setOfferCode('')
    setAnswerCode('')
    setError('')
    setPeers([])
    setRemoteCursors({})
    bumpConnection()
  }, [bumpConnection, clearStateTimer])

  const broadcastPeers = useCallback(() => {
    const list = [
      { ...selfRef.current, role: 'host' },
      ...[...hostPeersRef.current.values()].map((peer) => ({ ...peer.user, role: 'guest' })),
    ]
    setPeers(list)
    for (const peer of hostPeersRef.current.values()) {
      send(peer.channel, { type: 'peers', peers: list })
    }
  }, [])

  const upsertCursor = useCallback((from, user, x, y, active) => {
    const point = {
      x: Number(x),
      y: Number(y),
    }
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return
    setRemoteCursors((current) => ({
      ...current,
      [from]: {
        id: from,
        name: user?.name || 'Guest',
        color: user?.color || pickColor(from),
        x: point.x,
        y: point.y,
        active: Boolean(active),
        seen: Date.now(),
      },
    }))
  }, [])

  const sendStateToPeer = useCallback((peer) => {
    const workspace = canonicalWorkspace(nodesRef.current, projectNameRef.current)
    if (send(peer.channel, { type: 'state', workspace })) {
      peer.lastSent = workspace
    }
  }, [])

  const flushCursor = useCallback(() => {
    const point = pendingCursorRef.current
    if (!point) return
    pendingCursorRef.current = null
    lastCursorAtRef.current = performance.now()

    if (roleRef.current === 'host') {
      const message = {
        type: 'cursor',
        from: selfRef.current.id,
        user: selfRef.current,
        ...point,
      }
      for (const peer of hostPeersRef.current.values()) send(peer.channel, message)
    } else if (roleRef.current === 'guest') {
      send(guestRef.current?.channel, {
        type: 'cursor',
        from: selfRef.current.id,
        user: selfRef.current,
        ...point,
      })
    }
  }, [])

  const scheduleState = useCallback(() => {
    clearStateTimer()
    stateTimerRef.current = window.setTimeout(() => {
      stateTimerRef.current = null
      const workspace = canonicalWorkspace(nodesRef.current, projectNameRef.current)
      if (roleRef.current === 'host') {
        for (const peer of hostPeersRef.current.values()) {
          if (send(peer.channel, { type: 'state', workspace })) peer.lastSent = workspace
        }
      } else if (roleRef.current === 'guest') {
        send(guestRef.current?.channel, { type: 'state', workspace })
      }
    }, STATE_DEBOUNCE)
  }, [clearStateTimer])

  const dropHostPeer = useCallback(
    (peer) => {
      if (!peer) return
      if (hostPeersRef.current.get(peer.id) === peer) {
        hostPeersRef.current.delete(peer.id)
      }
      closePeer(peer.pc, peer.channel)
      setRemoteCursors((current) => {
        if (!current[peer.id]) return current
        const next = { ...current }
        delete next[peer.id]
        return next
      })
      broadcastPeers()
      setStatus((current) =>
        current === 'error' ? current : hostPeersRef.current.size ? 'connected' : 'idle',
      )
      bumpConnection()
    },
    [broadcastPeers, bumpConnection],
  )

  const handleHostMessage = useCallback(
    (peer, message) => {
      if (!message) return

      if (message.type === 'cursor') {
        upsertCursor(peer.id, peer.user, message.x, message.y, message.active)
        for (const other of hostPeersRef.current.values()) {
          if (other.id === peer.id) continue
          send(other.channel, {
            type: 'cursor',
            from: peer.id,
            user: peer.user,
            x: message.x,
            y: message.y,
            active: message.active,
          })
        }
        return
      }

      if (message.type === 'state' && message.workspace) {
        const incoming = canonicalWorkspace(
          message.workspace.nodes,
          message.workspace.projectName,
        )
        const base = peer.lastSent || canonicalWorkspace([], '')
        if (workspaceSignature(incoming) === workspaceSignature(base)) return
        onRemoteRef.current({ mode: 'merge', base, incoming })
        return
      }

      if (message.type === 'request-state') {
        sendStateToPeer(peer)
        return
      }

      if (message.type === 'bye') dropHostPeer(peer)
    },
    [dropHostPeer, sendStateToPeer, upsertCursor],
  )

  const bindHostChannel = useCallback(
    (pc, channel) => {
      let peer = null

      channel.onopen = () => {
        setStatus('connected')
        bumpConnection()
      }
      channel.onmessage = (event) => {
        const message = readMessage(event)
        if (!message) return

        if (message.type === 'hello') {
          if (peer) {
            // Name/presence update on an already connected channel.
            peer.user = normalizeUser(message.user)
            broadcastPeers()
            return
          }

          const user = normalizeUser(message.user)
          peer = {
            id: user.id,
            user,
            pc,
            channel,
            lastSent: canonicalWorkspace(nodesRef.current, projectNameRef.current),
          }
          hostPeersRef.current.set(user.id, peer)

          const host = { ...selfRef.current, role: 'host' }
          const list = [
            host,
            ...[...hostPeersRef.current.values()].map((item) => ({
              ...item.user,
              role: 'guest',
            })),
          ]
          send(channel, { type: 'welcome', host, peers: list })
          send(channel, {
            type: 'state',
            workspace: canonicalWorkspace(nodesRef.current, projectNameRef.current),
          })
          setPeers(list)
          for (const other of hostPeersRef.current.values()) {
            if (other.id !== user.id) send(other.channel, { type: 'peers', peers: list })
          }
          setOfferCode('')
          pendingRef.current = null
          setStatus('connected')
          bumpConnection()
          return
        }

        if (peer) handleHostMessage(peer, message)
      }
      channel.onclose = () => {
        if (peer) dropHostPeer(peer)
      }
      pc.onconnectionstatechange = () => {
        if (peer && ['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
          dropHostPeer(peer)
        }
      }
    },
    [broadcastPeers, bumpConnection, dropHostPeer, handleHostMessage],
  )

  const createHostOffer = useCallback(async () => {
    setError('')
    setStatus('creating')
    if (pendingRef.current) {
      closePeer(pendingRef.current.pc, pendingRef.current.channel)
      pendingRef.current = null
    }

    try {
      const { pc, channel, code } = await createOffer()
      pendingRef.current = { pc, channel }
      bindHostChannel(pc, channel)
      setOfferCode(code)
      setAnswerCode('')
      setStatus('host-offer')
      bumpConnection()
    } catch (cause) {
      setError(cause.message || 'Could not create the invite.')
      setStatus('error')
    }
  }, [bindHostChannel, bumpConnection])

  const startHost = useCallback(async () => {
    resetSession()
    setRole('host')
    roleRef.current = 'host'
    await createHostOffer()
  }, [createHostOffer, resetSession])

  const acceptAnswer = useCallback(async (code) => {
    const pending = pendingRef.current
    if (!pending?.pc) {
      setError('Generate an invite first, then paste the guest answer.')
      return
    }

    setError('')
    setStatus('host-connecting')
    try {
      await applyAnswer(pending.pc, code)
      setAnswerCode('')
    } catch (cause) {
      setError(cause.message || 'Could not connect that answer.')
      setStatus('host-offer')
    }
  }, [])

  const handleGuestMessage = useCallback(
    (message) => {
      if (!message) return

      if (message.type === 'welcome') {
        if (Array.isArray(message.peers) && message.peers.length) {
          setPeers(
            message.peers.map((person) => ({
              ...normalizeUser(person),
              role: person.role === 'host' ? 'host' : 'guest',
            })),
          )
        }
        return
      }

      if (message.type === 'peers' && Array.isArray(message.peers)) {
        setPeers(
          message.peers.map((person) => ({
            ...normalizeUser(person),
            role: person.role === 'host' ? 'host' : 'guest',
          })),
        )
        return
      }

      if (message.type === 'state' && message.workspace) {
        const workspace = canonicalWorkspace(
          message.workspace.nodes,
          message.workspace.projectName,
        )
        // Cancel any local proposal queued against the pre-sync canvas.
        clearStateTimer()
        lastAppliedRef.current = workspaceSignature(workspace)
        guestInitializedRef.current = true
        setStatus('connected')
        onRemoteRef.current({ mode: 'replace', workspace })
        bumpConnection()
        return
      }

      if (message.type === 'cursor') {
        if (message.from === selfRef.current.id) return
        upsertCursor(
          message.from,
          message.user,
          message.x,
          message.y,
          message.active,
        )
        return
      }

      if (message.type === 'bye') {
        resetSession()
        setError('The host ended the session.')
      }
    },
    [bumpConnection, clearStateTimer, resetSession, upsertCursor],
  )

  const bindGuestChannel = useCallback(
    (channel) => {
      if (!channel) return
      if (guestRef.current) guestRef.current.channel = channel
      channel.onopen = () => {
        guestOpenRef.current = true
        bumpConnection()
        send(channel, { type: 'hello', user: selfRef.current })
        send(channel, { type: 'request-state' })
      }
      channel.onmessage = (event) => handleGuestMessage(readMessage(event))
      channel.onclose = () => {
        guestOpenRef.current = false
        setPeers([])
        setRemoteCursors({})
        setStatus((current) => (current === 'error' ? current : 'disconnected'))
      }
      channel.onerror = () => {
        setError('The peer connection dropped.')
        setStatus('error')
      }
    },
    [bumpConnection, handleGuestMessage],
  )

  const joinWithOffer = useCallback(
    async (code) => {
      resetSession()
      setRole('guest')
      roleRef.current = 'guest'
      setStatus('creating')
      setError('')

      try {
        const { pc, code: answer } = await createAnswer(code, {
          onChannel: bindGuestChannel,
        })
        guestRef.current = { pc, channel: null }
        pc.onconnectionstatechange = () => {
          if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
            setStatus((current) => (current === 'error' ? current : 'disconnected'))
          }
        }
        setAnswerCode(answer)
        setStatus('guest-waiting')
      } catch (cause) {
        setError(cause.message || 'Could not read that invite.')
        setStatus('error')
      }
    },
    [bindGuestChannel, resetSession],
  )

  const leave = useCallback(() => {
    const token = sessionTokenRef.current
    if (roleRef.current === 'host') {
      for (const peer of hostPeersRef.current.values()) {
        send(peer.channel, { type: 'bye' })
      }
    } else if (roleRef.current === 'guest') {
      send(guestRef.current?.channel, { type: 'bye' })
    }
    // Give the reliable data channel a moment to flush the bye before closing.
    window.setTimeout(() => {
      if (sessionTokenRef.current === token) resetSession()
    }, 140)
  }, [resetSession])

  const updateSelf = useCallback(
    (patch) => {
      const next = normalizeUser({ ...selfRef.current, ...patch })
      selfRef.current = next
      setSelf(next)
      try {
        window.sessionStorage.setItem(USER_KEY, JSON.stringify(next))
      } catch {
        // Ignore unavailable storage.
      }
      if (roleRef.current === 'host') {
        broadcastPeers()
      } else if (roleRef.current === 'guest') {
        send(guestRef.current?.channel, { type: 'hello', user: next })
      }
    },
    [broadcastPeers],
  )

  const sendCursor = useCallback(
    (x, y, active = true) => {
      pendingCursorRef.current = { x, y, active }
      const elapsed = performance.now() - lastCursorAtRef.current

      if (active && elapsed < CURSOR_THROTTLE) {
        if (!cursorTimerRef.current) {
          cursorTimerRef.current = window.setTimeout(() => {
            cursorTimerRef.current = null
            flushCursor()
          }, CURSOR_THROTTLE - elapsed)
        }
        return
      }

      if (cursorTimerRef.current) {
        window.clearTimeout(cursorTimerRef.current)
        cursorTimerRef.current = null
      }
      flushCursor()
    },
    [flushCursor],
  )

  useEffect(() => {
    if (role !== 'host' && role !== 'guest') return undefined
    const timer = window.setInterval(() => {
      setRemoteCursors((current) => {
        const now = Date.now()
        let changed = false
        const next = {}
        for (const [id, cursor] of Object.entries(current)) {
          if (now - cursor.seen <= CURSOR_TTL) next[id] = cursor
          else changed = true
        }
        return changed ? next : current
      })
    }, 3000)
    return () => window.clearInterval(timer)
  }, [role])

  useEffect(() => {
    if (!role) return
    if (role === 'host' && !hostPeersRef.current.size) return
    if (role === 'guest' && (!guestOpenRef.current || !guestInitializedRef.current)) return

    const workspace = canonicalWorkspace(nodes, projectName)
    const signature = workspaceSignature(workspace)
    if (signature === lastAppliedRef.current) return
    scheduleState()
  }, [connectionEpoch, nodes, projectName, role, scheduleState])

  useEffect(() => () => {
    clearStateTimer()
    if (cursorTimerRef.current) window.clearTimeout(cursorTimerRef.current)
  }, [clearStateTimer])

  const cursors = useMemo(
    () => Object.values(remoteCursors).filter((cursor) => cursor.active),
    [remoteCursors],
  )

  const participants = useMemo(() => {
    const list = peers.length ? peers : [{ ...self, role: role || 'guest' }]
    const seen = new Set()
    return list.filter((person) => {
      if (!person?.id || seen.has(person.id)) return false
      seen.add(person.id)
      return true
    })
  }, [peers, role, self])

  const connectedCount = Math.max(0, participants.length - 1)

  return {
    self,
    role,
    status,
    error,
    offerCode,
    answerCode,
    peers: participants,
    connectedCount,
    cursors,
    startHost,
    createHostOffer,
    acceptAnswer,
    joinWithOffer,
    leave,
    updateSelf,
    sendCursor,
    clearError: () => setError(''),
  }
}
