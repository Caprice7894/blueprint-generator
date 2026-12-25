import { useEffect, useLayoutEffect, useRef } from 'react'
import { listenMcpRequests, respondMcp } from '../collab/lan'
import { handleMcpMessage } from './mcp'
import { isTauri } from '../platform'

/**
 * Bridge Rust MCP HTTP requests into the React host. Only the desktop host
 * runs this listener; browser guests connect their AI clients to the host's
 * `/mcp` endpoint using their per-user token.
 */
export function useMcpHost({
  self,
  peers,
  applyWorkspace,
  requestApproval,
  onPresence,
  onJournal,
}) {
  const sessionsRef = useRef(new Map())
  const depsRef = useRef({})

  useLayoutEffect(() => {
    depsRef.current = {
      self,
      peers,
      applyWorkspace,
      requestApproval,
      onPresence,
      onJournal,
    }
  })

  // Drop MCP session bindings (and their ephemeral canvas presence) as soon as
  // a collaborator leaves, so host memory does not grow with old guests.
  useEffect(() => {
    const activeIds = new Set(
      [self?.id, ...(peers || []).map((person) => person?.id)].filter(Boolean),
    )
    if (!activeIds.size) return
    for (const [key, session] of sessionsRef.current) {
      if (activeIds.has(session.userId)) continue
      sessionsRef.current.delete(key)
      if (!session.boundGroupId) continue
      depsRef.current.onPresence?.({
        userId: session.userId,
        userName: session.userName,
        sessionId: session.sessionId,
        tool: 'disconnect',
        status: 'offline',
      })
    }
  }, [peers, self?.id])

  useEffect(() => {
    if (!isTauri()) return undefined
    let active = true
    let unlisten = null

    const start = async () => {
      const stop = await listenMcpRequests(async (payload) => {
        if (!active) return
        const deps = depsRef.current
        const user = (deps.peers || []).find((person) => person.id === payload.userId)
        const userName =
          user?.name ||
          (deps.self?.id === payload.userId ? deps.self?.name : '') ||
          `Guest ${String(payload.userId).slice(-4)}`

        let response
        try {
          response = await handleMcpMessage({
            body: payload.body,
            context: {
              userId: payload.userId,
              userName,
              sessionId: payload.sessionId,
            },
            sessions: sessionsRef.current,
            applyWorkspace: deps.applyWorkspace,
            requestApproval: deps.requestApproval,
            onPresence: deps.onPresence,
            onJournal: deps.onJournal,
          })
        } catch (error) {
          response = {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32603,
              message: error?.message || 'Internal MCP host error.',
            },
          }
        }

        try {
          await respondMcp(payload.requestId, response ? JSON.stringify(response) : '')
        } catch {
          // The Rust side may have timed out; nothing else to do.
        }
      })
      if (!active) {
        try {
          stop?.()
        } catch {
          // Listener already removed.
        }
        return
      }
      unlisten = stop
    }

    start().catch(() => {
      // A web build (or a Tauri run without the LAN listener) has no event.
    })

    return () => {
      active = false
      try {
        unlisten?.()
      } catch {
        // Ignore already-removed listeners.
      }
    }
  }, [])

  return {
    sessions: sessionsRef,
    clearUser: (userId) => {
      for (const key of sessionsRef.current.keys()) {
        if (key.startsWith(`${userId}:`)) sessionsRef.current.delete(key)
      }
    },
  }
}
