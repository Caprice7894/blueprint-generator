import { useViewport, ViewportPortal } from '@xyflow/react'

export default function RemoteCursors({ cursors }) {
  const { zoom } = useViewport()
  const scale = zoom > 0 ? 1 / zoom : 1

  if (!cursors.length) return null

  return (
    <ViewportPortal>
      {cursors.map((cursor) => (
        <div
          key={cursor.id}
          className="remote-cursor"
          style={{
            transform: `translate(${cursor.x}px, ${cursor.y}px) scale(${scale})`,
            color: cursor.color,
          }}
          data-remote-user={cursor.name}
        >
          <svg
            className="remote-cursor__arrow"
            width="19"
            height="19"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              d="M4 2.4 20 11l-7.4 1.9-2.9 7.4L4 2.4z"
              fill="currentColor"
              stroke="rgba(7, 11, 18, 0.9)"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
          <span className="remote-cursor__label" style={{ backgroundColor: cursor.color }}>
            {cursor.name}
          </span>
        </div>
      ))}
    </ViewportPortal>
  )
}
