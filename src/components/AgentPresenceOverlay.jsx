import { useMemo } from 'react'
import { useViewport } from '@xyflow/react'

const FALLBACK_SIZE = {
  model: { width: 254, height: 190 },
  controller: { width: 254, height: 170 },
}

function boundsForGroup(nodes, groupName) {
  const members = (nodes || []).filter(
    (node) => String(node.data?.group || '').trim() === groupName,
  )
  if (!members.length) return null
  return members.reduce(
    (result, node) => {
      const fallback = FALLBACK_SIZE[node.type] || FALLBACK_SIZE.model
      const width = node.measured?.width || node.width || fallback.width
      const height = node.measured?.height || node.height || fallback.height
      const x = node.position?.x || 0
      const y = node.position?.y || 0
      return {
        left: Math.min(result.left, x),
        top: Math.min(result.top, y),
        right: Math.max(result.right, x + width),
        bottom: Math.max(result.bottom, y + height),
      }
    },
    {
      left: Number.POSITIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY,
    },
  )
}

/** Ephemeral overlay showing which group each connected AI agent is editing. */
export default function AgentPresenceOverlay({ agents = [], nodes = [] }) {
  const viewport = useViewport()
  const groups = useMemo(() => {
    const byGroup = new Map()
    for (const agent of agents || []) {
      if (!agent?.groupName) continue
      const list = byGroup.get(agent.groupName) || []
      list.push(agent)
      byGroup.set(agent.groupName, list)
    }

    return [...byGroup.entries()]
      .map(([groupName, list]) => {
        const bounds = boundsForGroup(nodes, groupName)
        if (!bounds) return null
        return { groupName, list, bounds }
      })
      .filter(Boolean)
  }, [agents, nodes])

  if (!groups.length) return null

  return (
    <div className="agent-presence-layer" aria-live="polite">
      {groups.map(({ groupName, list, bounds }) => {
        const zoom = viewport.zoom || 1
        const left = bounds.left * zoom + viewport.x
        const top = bounds.top * zoom + viewport.y
        const width = (bounds.right - bounds.left) * zoom
        const height = (bounds.bottom - bounds.top) * zoom
        const working = list.some((agent) => agent.status === 'working')
        return (
          <div
            key={groupName}
            className={`agent-presence${working ? ' is-working' : ''}`}
            style={{ left, top, width, height }}
          >
            <div className="agent-presence__badges">
              {list.map((agent) => (
                <span
                  className={`agent-presence__badge${agent.status === 'working' ? ' is-working' : ''}`}
                  key={`${agent.userId}:${agent.sessionId}`}
                  title={`${agent.userName || 'Guest'} · ${agent.tool || 'AI'}${agent.summary ? ` · ${agent.summary}` : ''}`}
                >
                  <span className="agent-presence__pulse" />
                  <strong>{agent.userName || 'Guest'}</strong>
                  <span>{agent.status === 'working' ? agent.tool || 'editing' : 'AI connected'}</span>
                </span>
              ))}
            </div>
            <span className="agent-presence__group">{groupName}</span>
          </div>
        )
      })}
    </div>
  )
}
