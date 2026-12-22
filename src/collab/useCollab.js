import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyAnswer, closePeer, createAnswer, createOffer } from './signaling'
import {
  LanChannel,
  createLanGuest,
  listenLan,
  startLanHost,
  stopLanHost,
} from './lan'
import {
  canonicalWorkspace,
  reconcileGuestWorkspace,
  workspaceSignature,
} from './workspace'
import { uid } from '../blueprint/utils'
import { deriveAiToken } from '../ai/token'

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
  const id = String(user.id || uid('user')).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 96) || uid('user')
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
  const [transport, setTransport] = useState(null)
  const [lanHost, setLanHost] = useState(null)
  const [agents, setAgents] = useState([])
  const [aiAccess, setAiAccess] = useState(null)
  const [aiJournal, setAiJournal] = useState([])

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
  const guestBaseRef = useRef(null)
  const lastAppliedRef = useRef('')
  const lastHostSentRef = useRef('')
  const stateTimerRef = useRef(null)
  const cursorTimerRef = useRef(null)
  const lastCursorAtRef = useRef(0)
  const pendingCursorRef = useRef(null)
  const sessionTokenRef = useRef(0)
  const lanRef = useRef({ unlisten: null, channels: new Map(), host: false })
  const lanHostRef = useRef(null)
  const agentsRef = useRef([])
  const aiJournalsRef = useRef({})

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

  useEffect(() => {
    lanHostRef.current = lanHost
  }, [lanHost])

  useEffect(() => {
    agentsRef.current = agents
  }, [agents])

  const bumpConnection = useCallback(() => setConnectionEpoch((value) => value + 1), [])

  const clearStateTimer = useCallback(() => {
    if (stateTimerRef.current) {
      window.clearTimeout(stateTimerRef.current)
      stateTimerRef.current = null
    }
  }, [])

  const teardownLan = useCallback(() => {
    const state = lanRef.current
    if (state.unlisten) {
      state.unlisten()
      state.unlisten = null
    }

    const channels = [...state.channels.values()]
    state.channels.clear()
    const wasHost = state.host
    state.host = false

    if (wasHost) {
      stopLanHost()
    } else {
      for (const channel of channels) channel.close()
    }

    setTransport(null)
    setLanHost(null)
    lanHostRef.current = null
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
    teardownLan()
    guestBaseRef.current = null
    lastAppliedRef.current = ''
    lastHostSentRef.current = ''
    roleRef.current = null
    setRole(null)
    setStatus('idle')
    setOfferCode('')
    setAnswerCode('')
    setError('')
    setPeers([])
    setRemoteCursors({})
    setAgents([])
    agentsRef.current = []
    setAiAccess(null)
    setAiJournal([])
    bumpConnection()
  }, [bumpConnection, clearStateTimer, teardownLan])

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

  const applyAgentPresence = useCallback((entry) => {
    if (!entry || !entry.userId || !entry.sessionId) return
    const key = `${entry.userId}:${entry.sessionId}`
    setAgents((current) => {
      const next = current.filter((agent) => `${agent.userId}:${agent.sessionId}` !== key)
      if (entry.status !== 'offline' && (entry.groupName || entry.groupId)) {
        next.push({ ...entry, key, seen: Date.now() })
      }
      agentsRef.current = next
      return next
    })
  }, [])

  const broadcastAgents = useCallback((list) => {
    const message = { type: 'agent-presence-list', agents: list }
    for (const peer of hostPeersRef.current.values()) send(peer.channel, message)
  }, [])

  const publishAgentPresence = useCallback(
    (entry) => {
      if (!entry) return
      applyAgentPresence(entry)
      if (roleRef.current === 'host') {
        const key = `${entry.userId}:${entry.sessionId}`
        const next = agentsRef.current.filter(
          (agent) => `${agent.userId}:${agent.sessionId}` !== key,
        )
        if (entry.status !== 'offline' && (entry.groupName || entry.groupId)) {
          next.push({ ...entry, key, seen: Date.now() })
        }
        agentsRef.current = next
        broadcastAgents(next)
      }
    },
    [applyAgentPresence, broadcastAgents],
  )

  const sendAiJournal = useCallback((userId, entries) => {
    aiJournalsRef.current[userId] = entries
    if (roleRef.current !== 'host') return
    if (!userId || userId === selfRef.current.id) return
    const peer = hostPeersRef.current.get(userId)
    if (peer) send(peer.channel, { type: 'ai-journal', entries })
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
      const signature = workspaceSignature(workspace)
      if (roleRef.current === 'host') {
        if (signature === lastHostSentRef.current) return
        let sent = false
        for (const peer of hostPeersRef.current.values()) {
          if (send(peer.channel, { type: 'state', workspace })) {
            peer.lastSent = workspace
            sent = true
          }
        }
        if (sent) lastHostSentRef.current = signature
      } else if (roleRef.current === 'guest') {
        if (signature === lastAppliedRef.current) return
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
      const nextAgents = agentsRef.current.filter((agent) => agent.userId !== peer.id)
      agentsRef.current = nextAgents
      setAgents(nextAgents)
      if (roleRef.current === 'host') broadcastAgents(nextAgents)
      broadcastPeers()
      setStatus((current) =>
        current === 'error' ? current : hostPeersRef.current.size ? 'connected' : 'idle',
      )
      bumpConnection()
    },
    [broadcastAgents, broadcastPeers, bumpConnection],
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
          const hostInfo = lanHostRef.current
          const baseToken = hostInfo?.token || ''
          const aiToken = deriveAiToken(baseToken, user.id)
          const mcpUrl =
            hostInfo?.mcpUrls?.[0] ||
            (hostInfo?.urls?.[0]
              ? `${hostInfo.urls[0].replace(/^ws:/, 'http:').split('/?')[0]}/mcp`
              : '')
          send(channel, {
            type: 'welcome',
            host,
            peers: list,
            ...(aiToken && mcpUrl ? { ai: { token: aiToken, url: mcpUrl } } : {}),
          })
          const guestJournal = aiJournalsRef.current[user.id]
          if (Array.isArray(guestJournal)) {
            send(channel, { type: 'ai-journal', entries: guestJournal })
          }
          send(channel, {
            type: 'state',
            workspace: canonicalWorkspace(nodesRef.current, projectNameRef.current),
          })
          if (agentsRef.current.length) {
            send(channel, { type: 'agent-presence-list', agents: agentsRef.current })
          }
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
      if (pc) {
        pc.onconnectionstatechange = () => {
          if (peer && ['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
            dropHostPeer(peer)
          }
        }
      }
    },
    [broadcastPeers, bumpConnection, dropHostPeer, handleHostMessage],
  )

  const openLanHost = useCallback(async () => {
    const state = lanRef.current
    const token = sessionTokenRef.current
    state.host = true
    setTransport('lan')

    let unlisten
    try {
      unlisten = await listenLan({
        onMessage: (clientId, text) => {
          state.channels.get(clientId)?.receive(text)
        },
        onPeer: (clientId, connected) => {
          if (connected) {
            if (state.channels.has(clientId)) return
            const channel = new LanChannel(clientId)
            state.channels.set(clientId, channel)
            bindHostChannel(null, channel)
            channel.open()
          } else {
            const channel = state.channels.get(clientId)
            if (!channel) return
            state.channels.delete(clientId)
            channel.remoteClose()
          }
        },
      })
    } catch (cause) {
      state.host = false
      setError(cause?.message || 'Could not subscribe to LAN events.')
      setStatus('error')
      return
    }

    if (sessionTokenRef.current !== token) {
      unlisten()
      state.host = false
      return
    }
    state.unlisten = unlisten

    try {
      const info = await startLanHost()
      if (sessionTokenRef.current !== token) {
        stopLanHost()
        return
      }
      lanHostRef.current = info
      setLanHost(info)
      if (info?.token) {
        const url =
          info.mcpUrls?.[0] ||
          (info.urls?.[0]
            ? `${info.urls[0].replace(/^ws:/, 'http:').split('/?')[0]}/mcp`
            : '')
        if (url) {
          setAiAccess({ token: deriveAiToken(info.token, selfRef.current.id), url })
        }
      }
      setStatus('connected')
      bumpConnection()
    } catch (cause) {
      if (sessionTokenRef.current !== token) return
      state.unlisten?.()
      state.unlisten = null
      state.host = false
      setError(cause?.message || String(cause) || 'Could not start the LAN session.')
      setStatus('error')
    }
  }, [bindHostChannel, bumpConnection])

  const startHostOnLan = useCallback(async () => {
    resetSession()
    setRole('host')
    roleRef.current = 'host'
    setStatus('creating')
    setError('')
    await openLanHost()
  }, [openLanHost, resetSession])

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
    setTransport('webrtc')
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
        if (message.ai?.token && message.ai?.url) setAiAccess(message.ai)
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
        const incoming = canonicalWorkspace(
          message.workspace.nodes,
          message.workspace.projectName,
        )
        const wasInitialized = guestInitializedRef.current
        const result = reconcileGuestWorkspace({
          local: {
            nodes: nodesRef.current,
            projectName: projectNameRef.current,
          },
          base: guestBaseRef.current,
          incoming,
        })
        guestInitializedRef.current = true
        guestBaseRef.current = incoming
        lastAppliedRef.current = workspaceSignature(incoming)
        setStatus('connected')
        // Only the initial handshake replaces the canvas outright; later
        // host updates are merged so unsent local keystrokes survive.
        if (!wasInitialized) clearStateTimer()
        if (result.changed) {
          onRemoteRef.current({ mode: 'replace', workspace: result.workspace })
        }
        if (result.pendingLocal) scheduleState()
        bumpConnection()
        return
      }

      if (message.type === 'agent-presence-list' && Array.isArray(message.agents)) {
        const now = Date.now()
        const next = message.agents.map((agent) => ({ ...agent, seen: now }))
        agentsRef.current = next
        setAgents(next)
        return
      }

      if (message.type === 'agent-presence' && message.agent) {
        applyAgentPresence(message.agent)
        return
      }

      if (message.type === 'ai-journal' && Array.isArray(message.entries)) {
        setAiJournal(message.entries)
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
    [
      applyAgentPresence,
      bumpConnection,
      clearStateTimer,
      resetSession,
      scheduleState,
      upsertCursor,
    ],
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
        setError('The collaboration connection dropped.')
        setStatus('error')
      }
    },
    [bumpConnection, handleGuestMessage],
  )

  const joinOnLan = useCallback(
    async (invite) => {
      resetSession()
      setRole('guest')
      roleRef.current = 'guest'
      setStatus('creating')
      setError('')
      setTransport('lan')

      const state = lanRef.current
      const token = sessionTokenRef.current
      let guest
      try {
        guest = await createLanGuest(invite)
      } catch (cause) {
        setError(cause?.message || String(cause) || 'Could not reach the host.')
        setStatus('error')
        return
      }

      if (sessionTokenRef.current !== token) {
        guest.channel.close()
        return
      }

      const { channel } = guest
      const channelKey = channel.clientId || 'browser'
      state.channels.set(channelKey, channel)
      guestRef.current = { pc: null, channel }

      let unlisten
      try {
        unlisten = await guest.subscribe(
          (text) => channel.receive(text),
          (connected) => {
            if (!connected) channel.remoteClose()
          },
        )
      } catch (cause) {
        channel.close()
        state.channels.delete(channelKey)
        setError(cause?.message || 'Could not subscribe to LAN events.')
        setStatus('error')
        return
      }

      if (sessionTokenRef.current !== token) {
        unlisten()
        channel.close()
        state.channels.delete(channelKey)
        return
      }
      state.unlisten = unlisten

      bindGuestChannel(channel)
      guest.start()
    },
    [bindGuestChannel, resetSession],
  )

  const joinWithOffer = useCallback(
    async (code) => {
      resetSession()
      setRole('guest')
      roleRef.current = 'guest'
      setStatus('creating')
      setError('')
      setTransport('webrtc')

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
    if (!role) return undefined
    const timer = window.setInterval(() => {
      setAgents((current) => {
        const now = Date.now()
        const next = current.filter((agent) => now - agent.seen <= 300000)
        if (next.length !== current.length) {
          agentsRef.current = next
          if (roleRef.current === 'host') broadcastAgents(next)
          return next
        }
        return current
      })
    }, 15000)
    return () => window.clearInterval(timer)
  }, [broadcastAgents, role])

  useEffect(() => {
    if (!role) return
    if (role === 'host' && !hostPeersRef.current.size) return
    if (role === 'guest' && (!guestOpenRef.current || !guestInitializedRef.current)) return
    // Canonicalising and hashing the whole workspace is deferred to the
    // debounced timer, so dragging does not allocate a signature every frame.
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
    transport,
    lanHost,
    agents,
    aiAccess,
    aiJournal,
    publishAgentPresence,
    sendAiJournal,
    startHost,
    startHostOnLan,
    createHostOffer,
    acceptAnswer,
    joinWithOffer,
    joinOnLan,
    leave,
    updateSelf,
    sendCursor,
    clearError: () => setError(''),
  }
}
